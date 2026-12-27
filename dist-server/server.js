// server.ts
import "dotenv/config";
import crypto6 from "crypto";
import dns from "dns/promises";
import net from "net";
import cookieParser from "cookie-parser";
import express from "express";
import fs4 from "fs";
import path4 from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import nodemailer from "nodemailer";

// server/mediaUpload.ts
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
var DEFAULT_MEDIA_DIR = path.resolve(process.cwd(), "data", "product-images");
function getLocalMediaFilePath(rawName) {
  const clean = rawName.trim();
  if (!/^[a-f0-9]{32}\.(jpg|png|webp|gif)$/.test(clean)) {
    return null;
  }
  const filePath = path.join(DEFAULT_MEDIA_DIR, clean);
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const ext = clean.split(".").pop() || "jpg";
  const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/jpeg";
  return { path: filePath, mime };
}
function isCloudinaryConfigured() {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || "").trim();
  const preset = (process.env.CLOUDINARY_UPLOAD_PRESET || "").trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || "").trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || "").trim();
  return Boolean(cloudName && (preset || apiKey && apiSecret));
}
async function uploadToCloudinary(dataUrl, storeId) {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || "").trim();
  const preset = (process.env.CLOUDINARY_UPLOAD_PRESET || "").trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || "").trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || "").trim();
  const folder = `socialdesk/${storeId.replace(/[^a-zA-Z0-9_-]/g, "") || "store"}`;
  const form = new FormData();
  form.set("file", dataUrl);
  form.set("folder", folder);
  if (preset) {
    form.set("upload_preset", preset);
  } else if (apiKey && apiSecret) {
    const timestamp = String(Math.floor(Date.now() / 1e3));
    const sigBase = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
    const signature = crypto.createHash("sha1").update(sigBase).digest("hex");
    form.set("api_key", apiKey);
    form.set("timestamp", timestamp);
    form.set("signature", signature);
  } else {
    return { ok: false, error: "Cloudinary credentials incomplete." };
  }
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`;
  const resp = await fetch(endpoint, { method: "POST", body: form });
  const data = await resp.json();
  if (!resp.ok || !data.secure_url) {
    return {
      ok: false,
      error: data.error?.message || `Cloudinary upload failed (HTTP ${resp.status}).`
    };
  }
  return {
    ok: true,
    url: data.secure_url,
    publicId: data.public_id || `cld-${Date.now()}`
  };
}
async function handleProductImageUpload(params) {
  const rawDataUrl = params.imageDataUrl.trim();
  const match = rawDataUrl.match(
    /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/
  );
  if (!match) {
    return {
      ok: false,
      status: 400,
      error: "Unsupported image format. Please upload PNG, JPG, WEBP, or GIF."
    };
  }
  const mime = match[1] === "image/jpg" ? "image/jpeg" : match[1];
  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : mime === "image/gif" ? "gif" : "jpg";
  const buf = Buffer.from(match[2], "base64");
  if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
    return {
      ok: false,
      status: 400,
      error: "Image file must be under 5 MB."
    };
  }
  const matchesMagic = ext === "png" && buf.length >= 8 && buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71 && buf[4] === 13 && buf[5] === 10 && buf[6] === 26 && buf[7] === 10 || ext === "jpg" && buf.length >= 3 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255 || ext === "gif" && buf.length >= 6 && buf.subarray(0, 4).toString("ascii") === "GIF8" && (buf[4] === 55 || buf[4] === 57) && buf[5] === 97 || ext === "webp" && buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP";
  if (!matchesMagic) {
    return {
      ok: false,
      status: 400,
      error: "Image content does not match the declared file type."
    };
  }
  if (isCloudinaryConfigured()) {
    try {
      const cld = await uploadToCloudinary(rawDataUrl, params.storeId);
      if (cld.ok) {
        return {
          ok: true,
          filename: cld.publicId,
          url: cld.url,
          provider: "cloudinary"
        };
      }
      console.warn("[mediaUpload] Cloudinary upload failed, falling back to local disk:", cld.error);
    } catch (err) {
      console.warn("[mediaUpload] Cloudinary request error, falling back to local disk:", err);
    }
  }
  try {
    fs.mkdirSync(DEFAULT_MEDIA_DIR, { recursive: true });
    const filename = `${crypto.randomBytes(16).toString("hex")}.${ext}`;
    fs.writeFileSync(path.join(DEFAULT_MEDIA_DIR, filename), buf);
    return {
      ok: true,
      filename,
      url: `${params.baseOrigin}/api/media/${filename}`,
      provider: "local_disk"
    };
  } catch {
    return {
      ok: false,
      status: 500,
      error: "Failed to save uploaded product image."
    };
  }
}

// server/metaConfig.ts
var RAW_VERSION = (process.env["META_GRAPH_API_VERSION"] || "").trim();
var VALID_VERSION = /^v\d{2}\.\d+$/.test(RAW_VERSION) ? RAW_VERSION : "v21.0";
var META_GRAPH_API_VERSION = VALID_VERSION;
var META_GRAPH_BASE_URL = `https://graph.facebook.com/${META_GRAPH_API_VERSION}`;
var INSTAGRAM_DM_MAX_CHARS = 1e3;
var FACEBOOK_DM_MAX_CHARS = 2e3;
var INSTAGRAM_COMMENT_MAX_CHARS = 2200;
function clampMetaMessageText(text, channel, kind = "dm") {
  const trimmed = (text ?? "").trim();
  const max = channel === "instagram" ? kind === "comment" ? INSTAGRAM_COMMENT_MAX_CHARS : INSTAGRAM_DM_MAX_CHARS : FACEBOOK_DM_MAX_CHARS;
  if (trimmed.length <= max) return trimmed;
  return trimmed.slice(0, max - 1).trimEnd() + "\u2026";
}
function normalizeMetaRecipientId(recipientId) {
  if (!recipientId) return "";
  return recipientId.trim().replace(/^meta-(?:fb|ig):/i, "").trim();
}
function isValidMetaRecipientId(recipientId) {
  const clean = normalizeMetaRecipientId(recipientId);
  return /^\d{5,32}$/.test(clean);
}
function isSyntheticIgRecipientId(channel, recipientId) {
  if (channel !== "instagram" || !recipientId) return false;
  return /^ig_/i.test(normalizeMetaRecipientId(recipientId));
}
function translateMetaGraphError(input, fallbackMessage = "Meta Graph API rejected this request.") {
  const code = typeof input.code === "number" ? input.code : null;
  const subcode = typeof input.error_subcode === "number" ? input.error_subcode : null;
  const rawMessage = (input.message || fallbackMessage).trim();
  const lower = rawMessage.toLowerCase();
  if (code === 10900 || lower.includes("already replied")) {
    return {
      code: code ?? 10900,
      subcode,
      category: "already_replied",
      userMessage: "Private Reply already sent to this comment.",
      actionHint: "Meta allows only 1 Private Reply DM per comment. Reply publicly on the comment or wait for the customer to message your Page.",
      needsReconnect: false,
      retryable: false,
      rawMessage
    };
  }
  if (code === 10903 || subcode === 1893049 || lower.includes("cant reply to this activity") || lower.includes("can't reply to this activity")) {
    return {
      code: code ?? 10903,
      subcode: subcode ?? 1893049,
      category: "window_closed",
      userMessage: "Facebook blocked sending a Private Reply DM to this comment.",
      actionHint: "This happens if the comment does not accept Private Replies, the commenter restricts Page messages, or (in Development Mode) the commenter is not a Tester on your Meta App. Reply publicly under the comment instead.",
      needsReconnect: false,
      retryable: false,
      rawMessage
    };
  }
  if (subcode === 2534025) {
    return {
      code: code ?? 100,
      subcode,
      category: "window_closed",
      userMessage: "This Instagram comment is no longer eligible for a Private Reply DM.",
      actionHint: "It may be older than 7 days, already replied to, deleted, or on a finished Live stream. Reply publicly on the comment instead.",
      needsReconnect: false,
      retryable: false,
      rawMessage
    };
  }
  if (subcode === 2534038) {
    return {
      code: code ?? 100,
      subcode,
      category: "invalid_request",
      userMessage: "Reply message exceeded Instagram\u2019s 1,000-character limit.",
      actionHint: "Shorten your reply template or message text and try again.",
      needsReconnect: false,
      retryable: false,
      rawMessage
    };
  }
  if (subcode === 1545041 || subcode === 2534041) {
    return {
      code: code ?? 200,
      subcode,
      category: "permission_denied",
      userMessage: "Instagram could not deliver this DM because the commenter is unavailable.",
      actionHint: "Their account may restrict message requests from businesses (or they are not added as an Instagram Tester while your Meta App is in Development mode).",
      needsReconnect: false,
      retryable: false,
      rawMessage
    };
  }
  if (code === 10 || code === 2018278 || code === 131047 || subcode === 2534022 || lower.includes("outside of allowed window") || lower.includes("re-engagement message")) {
    return {
      code: code ?? 10,
      subcode,
      category: "window_closed",
      userMessage: input.isCommentReply ? "Comment private-reply window closed (older than 7 days or already used)." : "24-hour messaging window closed.",
      actionHint: input.isCommentReply ? "Reply publicly on the comment or ask the customer to send a direct message first." : "Wait for the customer to reply again, or reach them via phone/approved WhatsApp template.",
      needsReconnect: false,
      retryable: false,
      rawMessage
    };
  }
  if (code === 190 || code === 102 || lower.includes("error validating access token") || lower.includes("session has expired") || lower.includes("token has expired")) {
    return {
      code: code ?? 190,
      subcode,
      category: "token_expired",
      userMessage: "Your Meta connection expired or was revoked.",
      actionHint: "Open Settings \u2192 Channels and click Reconnect Facebook & Instagram to refresh access.",
      needsReconnect: true,
      retryable: false,
      rawMessage
    };
  }
  if (code === 200 || code === 294 || code === 230 || lower.includes("requires pages_") || lower.includes("requires instagram_") || lower.includes("missing permission") || lower.includes("insufficient permissions")) {
    return {
      code: code ?? 200,
      subcode,
      category: "permission_denied",
      userMessage: "Missing required Meta permission for this action.",
      actionHint: "Reconnect your Meta account in Settings \u2192 Channels and keep all requested Page/Instagram permissions enabled.",
      needsReconnect: true,
      retryable: false,
      rawMessage
    };
  }
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80004 || code === 80006) {
    return {
      code,
      subcode,
      category: "rate_limited",
      userMessage: "Meta temporarily rate-limited requests for this Page/App.",
      actionHint: "Wait a minute and try again. Avoid rapid bulk posting or repeated manual syncs.",
      needsReconnect: false,
      retryable: true,
      rawMessage
    };
  }
  if (code === 368 || lower.includes("abusive") || lower.includes("temporarily blocked")) {
    return {
      code: code ?? 368,
      subcode,
      category: "spam_or_policy",
      userMessage: "Meta temporarily blocked this action under spam or policy protection.",
      actionHint: "Vary repetitive captions/replies and pause automated outbound posts briefly.",
      needsReconnect: false,
      retryable: false,
      rawMessage
    };
  }
  if (code === 9004 || code === 2207001 || code === 2207026 || code === 2207052 || lower.includes("only photo or video") || lower.includes("image could not be fetched")) {
    return {
      code,
      subcode,
      category: "media_error",
      userMessage: "Meta could not fetch or process the attached image URL.",
      actionHint: "Use a public HTTPS JPG/PNG image (Cloudinary CDN recommended rather than local disk uploads).",
      needsReconnect: false,
      retryable: false,
      rawMessage
    };
  }
  if (lower.includes("recipient[id]") || lower.includes("must be a valid id string")) {
    return {
      code: code ?? 100,
      subcode,
      category: "invalid_request",
      userMessage: "This contact does not have a valid numeric Meta messaging ID.",
      actionHint: "Ask the customer to send a direct message to your Page first, or reply publicly under their comment.",
      needsReconnect: false,
      retryable: false,
      rawMessage
    };
  }
  if (code === 100 || code === 2018001 || subcode === 2534014 || lower.includes("no matching user")) {
    return {
      code,
      subcode,
      category: "invalid_request",
      userMessage: "Meta could not find the target post, comment, or recipient.",
      actionHint: "The buyer may have deleted their comment/message or blocked the Page.",
      needsReconnect: false,
      retryable: false,
      rawMessage
    };
  }
  return {
    code,
    subcode,
    category: "unknown",
    userMessage: rawMessage,
    actionHint: "Retry in a moment or check Settings \u2192 Channels diagnostics.",
    needsReconnect: false,
    retryable: false,
    rawMessage
  };
}
function formatMetaErrorMessage(translated) {
  const codeTag = translated.code ? ` (#${translated.code})` : "";
  return `${translated.userMessage}${codeTag} ${translated.actionHint}`.trim();
}

// server/metaOAuth.ts
import crypto2 from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";

// src/utils/paymentQr.ts
function buildProductCheckoutUrl(params) {
  const cleanStoreId = params.storeId.trim();
  const cleanProductId = params.productId.trim();
  if (!cleanStoreId || !cleanProductId) return "";
  const base = (params.origin ?? "").replace(/\/$/, "");
  const search = new URLSearchParams();
  if (params.variant?.trim()) {
    search.set("v", params.variant.trim().slice(0, 80));
  }
  if (params.conversationId?.trim()) {
    search.set("c", params.conversationId.trim().slice(0, 128));
  }
  if (params.channel?.trim()) {
    search.set("ch", params.channel.trim().slice(0, 20));
  }
  const qs = search.toString();
  const path5 = `/buy/${encodeURIComponent(cleanStoreId)}/${encodeURIComponent(cleanProductId)}`;
  return `${base}${path5}${qs ? `?${qs}` : ""}`;
}

// src/utils/productColors.ts
var COLOR_PRESETS = [
  { label: "Black", hex: "#18181B" },
  { label: "White", hex: "#FFFFFF" },
  { label: "Off White", hex: "#F5F2EB" },
  { label: "Grey", hex: "#94A3B8" },
  { label: "Charcoal", hex: "#334155" },
  { label: "Navy", hex: "#1E3A5F" },
  { label: "Blue", hex: "#2563EB" },
  { label: "Sky Blue", hex: "#7DD3FC" },
  { label: "Teal", hex: "#0F766E" },
  { label: "Olive", hex: "#556B2F" },
  { label: "Sage", hex: "#9CAF88" },
  { label: "Forest", hex: "#166534" },
  { label: "Red", hex: "#DC2626" },
  { label: "Maroon", hex: "#7F1D1D" },
  { label: "Pink", hex: "#EC4899" },
  { label: "Baby Pink", hex: "#FBCFE8" },
  { label: "Mustard", hex: "#D97706" },
  { label: "Yellow", hex: "#EAB308" },
  { label: "Orange", hex: "#EA580C" },
  { label: "Peach", hex: "#FDBA74" },
  { label: "Cream", hex: "#FFFDD0" },
  { label: "Beige", hex: "#D6C7B2" },
  { label: "Sand", hex: "#C8B69E" },
  { label: "Khaki", hex: "#A89F74" },
  { label: "Brown", hex: "#78350F" },
  { label: "Terracotta", hex: "#C26B4A" },
  { label: "Purple", hex: "#7C3AED" },
  { label: "Lavender", hex: "#C4B5FD" },
  { label: "Gold", hex: "#CA8A04" },
  { label: "Silver", hex: "#CBD5E1" }
];
var DEFAULT_FALLBACK_HEX = "#94A3B8";
var STRICT_HEX_RE = /^#[0-9a-fA-F]{6}$/;
var SHORT_HEX_RE = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/;
var COLOR_LOOKUP = /* @__PURE__ */ new Map();
for (const preset of COLOR_PRESETS) {
  COLOR_LOOKUP.set(preset.label.toLowerCase(), preset);
}
var COLOR_ALIASES = [
  ["gray", { label: "Grey", hex: "#94A3B8" }],
  ["charcoal grey", { label: "Charcoal", hex: "#334155" }],
  ["dark grey", { label: "Charcoal", hex: "#334155" }],
  ["dark gray", { label: "Charcoal", hex: "#334155" }],
  ["light grey", { label: "Silver", hex: "#CBD5E1" }],
  ["light gray", { label: "Silver", hex: "#CBD5E1" }],
  ["navy blue", { label: "Navy", hex: "#1E3A5F" }],
  ["dark blue", { label: "Navy", hex: "#1E3A5F" }],
  ["royal blue", { label: "Blue", hex: "#2563EB" }],
  ["light blue", { label: "Sky Blue", hex: "#7DD3FC" }],
  ["olive green", { label: "Olive", hex: "#556B2F" }],
  ["sage green", { label: "Sage", hex: "#9CAF88" }],
  ["forest green", { label: "Forest", hex: "#166534" }],
  ["dark green", { label: "Forest", hex: "#166534" }],
  ["green", { label: "Green", hex: "#16A34A" }],
  ["mint", { label: "Mint", hex: "#86EFAC" }],
  ["burgundy", { label: "Maroon", hex: "#7F1D1D" }],
  ["wine", { label: "Maroon", hex: "#7F1D1D" }],
  ["crimson", { label: "Red", hex: "#DC2626" }],
  ["rose", { label: "Pink", hex: "#EC4899" }],
  ["ivory", { label: "Off White", hex: "#F5F2EB" }],
  ["offwhite", { label: "Off White", hex: "#F5F2EB" }],
  ["off-white", { label: "Off White", hex: "#F5F2EB" }],
  ["tan", { label: "Sand", hex: "#C8B69E" }],
  ["camel", { label: "Sand", hex: "#C8B69E" }],
  ["chocolate", { label: "Brown", hex: "#78350F" }],
  ["coffee", { label: "Brown", hex: "#78350F" }],
  ["espresso", { label: "Brown", hex: "#4A2511" }],
  ["rust", { label: "Terracotta", hex: "#C26B4A" }],
  ["coral", { label: "Coral", hex: "#F97316" }],
  ["lilac", { label: "Lavender", hex: "#C4B5FD" }],
  ["violet", { label: "Purple", hex: "#7C3AED" }],
  ["indigo", { label: "Indigo", hex: "#4338CA" }],
  ["denim", { label: "Denim", hex: "#3B5998" }],
  ["natural", { label: "Beige", hex: "#D6C7B2" }],
  ["nude", { label: "Beige", hex: "#D6C7B2" }],
  ["bronze", { label: "Bronze", hex: "#A16207" }],
  ["copper", { label: "Copper", hex: "#B45309" }],
  ["rose gold", { label: "Rose Gold", hex: "#E1A49D" }],
  ["emerald", { label: "Emerald", hex: "#059669" }],
  ["turquoise", { label: "Turquoise", hex: "#0D9488" }],
  ["cyan", { label: "Cyan", hex: "#06B6D4" }],
  ["magenta", { label: "Magenta", hex: "#DB2777" }],
  ["crimson red", { label: "Red", hex: "#DC2626" }],
  // Nepali / Romanized color aliases
  ["kalo", { label: "Black", hex: "#18181B" }],
  ["seto", { label: "White", hex: "#FFFFFF" }],
  ["rato", { label: "Red", hex: "#DC2626" }],
  ["nilo", { label: "Blue", hex: "#2563EB" }],
  ["hariyo", { label: "Green", hex: "#16A34A" }],
  ["pahelo", { label: "Yellow", hex: "#EAB308" }],
  ["gulabi", { label: "Pink", hex: "#EC4899" }],
  ["kharani", { label: "Grey", hex: "#94A3B8" }],
  ["kailo", { label: "Brown", hex: "#78350F" }],
  ["suntala", { label: "Orange", hex: "#EA580C" }],
  ["baijani", { label: "Purple", hex: "#7C3AED" }]
];
for (const [alias, preset] of COLOR_ALIASES) {
  if (!COLOR_LOOKUP.has(alias)) {
    COLOR_LOOKUP.set(alias, preset);
  }
}
function normalizeHex(hex) {
  if (!hex || typeof hex !== "string") return null;
  const trimmed = hex.trim();
  if (STRICT_HEX_RE.test(trimmed)) return trimmed.toUpperCase();
  const shortMatch = SHORT_HEX_RE.exec(trimmed);
  if (shortMatch) {
    return `#${shortMatch[1]}${shortMatch[1]}${shortMatch[2]}${shortMatch[2]}${shortMatch[3]}${shortMatch[3]}`.toUpperCase();
  }
  return null;
}
function resolveColorSwatchFromName(name) {
  const cleaned = String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!cleaned) return null;
  const exact = COLOR_LOOKUP.get(cleaned);
  if (exact) return exact;
  let bestMatch = null;
  for (const [key, preset] of COLOR_LOOKUP.entries()) {
    if (key.length < 3) continue;
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
    if (re.test(cleaned)) {
      if (!bestMatch || key.length > bestMatch.keyLen) {
        bestMatch = { keyLen: key.length, preset };
      }
    }
  }
  return bestMatch ? bestMatch.preset : null;
}
function parseColorToken(raw) {
  const str = String(raw || "").trim();
  if (!str) {
    return { label: "", hex: DEFAULT_FALLBACK_HEX, raw: "", isCustomHex: false };
  }
  const pipeIdx = str.lastIndexOf("|");
  if (pipeIdx > 0) {
    const label = str.slice(0, pipeIdx).trim();
    const maybeHex = normalizeHex(str.slice(pipeIdx + 1));
    if (label && maybeHex) {
      return {
        label,
        hex: maybeHex,
        raw: `${label}|${maybeHex}`,
        isCustomHex: true
      };
    }
  }
  const matched = resolveColorSwatchFromName(str);
  return {
    label: str,
    hex: matched ? matched.hex : DEFAULT_FALLBACK_HEX,
    raw: str,
    isCustomHex: false
  };
}
function formatColorLabels(colors) {
  if (!Array.isArray(colors) || colors.length === 0) return "";
  return colors.map((c) => parseColorToken(c).label).filter(Boolean).join(", ");
}
function combineOptionSelection(color, variant) {
  const cLabel = color ? parseColorToken(color).label : "";
  const vLabel = String(variant || "").trim();
  if (cLabel && vLabel) return `${cLabel} / ${vLabel}`;
  return cLabel || vLabel;
}

// src/utils/commentAutoReply.ts
var DEFAULT_GENERAL_KEYWORDS = ["link", "available", "order"];
var DEFAULT_GENERAL_TEMPLATE = "Hi {{name}}! Thanks for commenting. {{matchedProduct}}Order & pay directly here: {{checkoutLink}} Or reply with your size/color and our team will assist right away.";
var DEFAULT_PRICE_KEYWORDS = [
  "pp",
  "price",
  "prices",
  "pricing",
  "kati",
  "cost",
  "rate",
  "how much",
  "mrp",
  "amount"
];
var DEFAULT_PRICE_TEMPLATE = "Hi {{name}}! Thanks for asking about the price. {{matchedProduct}}Order & pay here: {{checkoutLink}} Or reply in DM with your preferred option and delivery area to confirm right away!";
var DEFAULT_DELIVERY_KEYWORDS = [
  "delivery",
  "deliver",
  "delivered",
  "shipping",
  "courier",
  "cod",
  "cash on delivery",
  "delivery charge",
  "home delivery",
  "valley"
];
var DEFAULT_DELIVERY_TEMPLATE = "Hi {{name}}! {{matchedProduct}}Standard delivery charge is {{shippingFee}}. {{shippingPolicy}} Reply with your delivery area and phone number to confirm your order.";
var DEFAULT_LOCATION_KEYWORDS = [
  "location",
  "address",
  "shop",
  "store",
  "where",
  "kata",
  "outlet",
  "visit",
  "pickup",
  "map"
];
var DEFAULT_LOCATION_TEMPLATE = "Hi {{name}}! Our shop location: {{shopLocation}}. You are welcome to visit us or reply with your delivery address for doorstep delivery!";
var DEFAULT_COMMENT_TRIGGER_CONFIG = {
  enabled: true,
  replyMode: "private_dm",
  storeId: "",
  appOrigin: "",
  storeName: "Our Shop",
  currency: "USD",
  shippingFee: 0,
  shippingPolicy: "Standard local delivery available.",
  shopLocation: "",
  shopMapUrl: "",
  keywords: DEFAULT_GENERAL_KEYWORDS,
  template: DEFAULT_GENERAL_TEMPLATE,
  priceKeywords: DEFAULT_PRICE_KEYWORDS,
  priceTemplate: DEFAULT_PRICE_TEMPLATE,
  deliveryKeywords: DEFAULT_DELIVERY_KEYWORDS,
  deliveryTemplate: DEFAULT_DELIVERY_TEMPLATE,
  locationKeywords: DEFAULT_LOCATION_KEYWORDS,
  locationTemplate: DEFAULT_LOCATION_TEMPLATE
};
var KNOWN_SIZE_TOKENS = /* @__PURE__ */ new Set([
  "xs",
  "s",
  "m",
  "l",
  "xl",
  "xxl",
  "2xl",
  "3xl",
  "4xl",
  "free",
  "onesize"
]);
var FALLBACK_COLOR_LEXICON = [
  { pattern: /\b(sky\s+blue)\b/i, label: "Sky Blue" },
  { pattern: /\b(royal\s+blue)\b/i, label: "Royal Blue" },
  { pattern: /\b(navy\s+blue|navy)\b/i, label: "Navy" },
  { pattern: /\b(baby\s+pink)\b/i, label: "Baby Pink" },
  { pattern: /\b(olive\s+green|olive)\b/i, label: "Olive" },
  { pattern: /\b(dark\s+green|forest\s+green)\b/i, label: "Dark Green" },
  { pattern: /\b(off\s+white|off-white)\b/i, label: "Off White" },
  { pattern: /\b(black|kalo)\b/i, label: "Black" },
  { pattern: /\b(white|seto)\b/i, label: "White" },
  { pattern: /\b(red|rato)\b/i, label: "Red" },
  { pattern: /\b(blue|nilo)\b/i, label: "Blue" },
  { pattern: /\b(green|hariyo)\b/i, label: "Green" },
  { pattern: /\b(pink)\b/i, label: "Pink" },
  { pattern: /\b(yellow|pahelo)\b/i, label: "Yellow" },
  { pattern: /\b(mustard)\b/i, label: "Mustard" },
  { pattern: /\b(cream)\b/i, label: "Cream" },
  { pattern: /\b(beige)\b/i, label: "Beige" },
  { pattern: /\b(khaki)\b/i, label: "Khaki" },
  { pattern: /\b(brown|coffee|chocolate)\b/i, label: "Brown" },
  { pattern: /\b(grey|gray|charcoal)\b/i, label: "Grey" },
  { pattern: /\b(purple|lavender|violet)\b/i, label: "Purple" },
  { pattern: /\b(maroon|burgundy|wine)\b/i, label: "Maroon" },
  { pattern: /\b(orange|peach|coral)\b/i, label: "Orange" },
  { pattern: /\b(gold|golden)\b/i, label: "Gold" },
  { pattern: /\b(silver)\b/i, label: "Silver" }
];
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function normalizeSocialPostId(raw) {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const storyFbid = url.searchParams.get("story_fbid")?.trim();
      const pageId = url.searchParams.get("id")?.trim();
      if (storyFbid) {
        const cleanStory = storyFbid.replace(/[^a-zA-Z0-9_-]/g, "");
        if (pageId && /^[0-9]+$/.test(pageId.trim())) {
          return `${pageId.trim()}_${cleanStory}`.slice(0, 120);
        }
        return cleanStory.slice(0, 120);
      }
      const fbid = url.searchParams.get("fbid")?.trim();
      if (fbid) {
        return fbid.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 120);
      }
      const pathMatch = url.pathname.match(
        /\/(?:posts|videos|reel|reels|photos\/[^/]+|p)\/([a-zA-Z0-9_-]+)/i
      );
      if (pathMatch?.[1]) {
        return pathMatch[1].slice(0, 120);
      }
      const numericSegs = url.pathname.split("/").map((s) => s.trim()).filter((s) => /^[0-9_]{6,}$/.test(s));
      if (numericSegs.length > 0) {
        return numericSegs[numericSegs.length - 1].slice(0, 120);
      }
    } catch {
    }
  }
  return trimmed.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 120);
}
function normalizeKeywordList(raw, fallback, allowEmpty = false) {
  if (!Array.isArray(raw)) return [...fallback];
  const cleaned = raw.filter((k) => typeof k === "string").map((k) => k.trim().toLowerCase()).filter(Boolean).slice(0, 20);
  if (cleaned.length === 0 && !allowEmpty) {
    return [...fallback];
  }
  return cleaned;
}
function matchesKeywordList(lowerText, keywords) {
  if (!lowerText || keywords.length === 0) return false;
  if (keywords.includes("*")) return true;
  return keywords.some((kw) => {
    const cleanKw = kw.trim().toLowerCase();
    if (!cleanKw) return false;
    if (cleanKw === "*") return true;
    const regex = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(cleanKw)}(?:$|[^a-z0-9])`, "i");
    return regex.test(lowerText);
  });
}
function formatCurrencyValue(amount, currency) {
  const safeAmount = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  const formatted = Number.isInteger(safeAmount) ? String(safeAmount) : safeAmount.toFixed(2);
  return `${currency || "USD"} ${formatted}`;
}
function isGenericShopperName(name) {
  const trimmed = (name ?? "").trim();
  return !trimmed || /^(Facebook Shopper|Instagram Shopper|Social Shopper|Customer|Shopper)\b/i.test(trimmed);
}
function postIdMatchesCandidate(candidate, target) {
  if (!candidate || !target) return false;
  const cLower = candidate.toLowerCase();
  const tLower = target.toLowerCase();
  if (cLower === tLower) return true;
  const cSuffix = cLower.includes("_") ? cLower.split("_").pop() || "" : cLower;
  const tSuffix = tLower.includes("_") ? tLower.split("_").pop() || "" : tLower;
  return cSuffix.length >= 6 && tSuffix.length >= 6 && cSuffix === tSuffix;
}
function findProductByPostIds(postIds, products) {
  const cleanIds = postIds.map((id) => normalizeSocialPostId(id)).filter(Boolean);
  if (cleanIds.length === 0 || products.length === 0) return null;
  for (const product of products) {
    const linked = Array.isArray(product.linkedPostIds) ? product.linkedPostIds : [];
    for (const linkedId of linked) {
      for (const candidate of cleanIds) {
        if (postIdMatchesCandidate(candidate, linkedId)) {
          return product;
        }
      }
    }
  }
  return null;
}
function findMatchingCatalogProduct(lowerText, products) {
  if (!lowerText || products.length === 0) return null;
  const explicitSkuMatches = Array.from(
    lowerText.matchAll(/\bsku[:\s#-]+([a-z0-9][a-z0-9._-]{1,39})\b/gi)
  ).map((m) => (m[1] || "").trim().toLowerCase());
  if (explicitSkuMatches.length > 0) {
    for (const product of products) {
      const lowerSku = (product.sku || "").trim().toLowerCase();
      if (lowerSku && explicitSkuMatches.includes(lowerSku)) {
        return product;
      }
    }
  }
  for (const product of products) {
    if (!product.name) continue;
    const lowerSku = (product.sku || "").trim().toLowerCase();
    if (lowerSku && lowerSku.length >= 2) {
      const skuRegex = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(lowerSku)}(?:$|[^a-z0-9])`, "i");
      if (skuRegex.test(lowerText)) {
        return product;
      }
    }
    const lowerName = product.name.trim().toLowerCase();
    if (lowerName.length >= 3) {
      const nameRegex = new RegExp(
        `(?:^|[^a-z0-9])${escapeRegex(lowerName)}(?:$|[^a-z0-9])`,
        "i"
      );
      if (nameRegex.test(lowerText)) {
        return product;
      }
    }
  }
  let best = null;
  const words = lowerText.split(/[^a-z0-9]+/).map((w) => w.trim()).filter((w) => w.length >= 3);
  const wordSet = new Set(words);
  for (const product of products) {
    if (!product.name) continue;
    const nameTokens = Array.from(
      new Set(
        product.name.toLowerCase().split(/[^a-z0-9]+/).map((w) => w.trim()).filter((w) => w.length >= 3)
      )
    );
    if (nameTokens.length === 0) continue;
    const hits = nameTokens.filter((t) => wordSet.has(t)).length;
    if (hits === 0) continue;
    const ratio = hits / nameTokens.length;
    if (!best || hits > best.score || hits === best.score && ratio > best.ratio) {
      best = { product, score: hits, ratio };
    }
  }
  return best && best.score >= 1 ? best.product : null;
}
function titleCaseLabel(value) {
  return value.trim().split(/\s+/).map((part) => part ? part[0].toUpperCase() + part.slice(1) : "").join(" ");
}
function extractVariantFromComment(commentText, variants = []) {
  const cleanComment = (commentText ?? "").trim();
  if (!cleanComment) return void 0;
  const lowerComment = cleanComment.toLowerCase();
  const cleanVariants = variants.map((v) => v.trim()).filter(Boolean);
  if (cleanVariants.length > 0) {
    const sortedByLen = [...cleanVariants].sort((a, b) => b.length - a.length);
    for (const variant of sortedByLen) {
      const lowerVar = variant.toLowerCase();
      const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(lowerVar)}(?:$|[^a-z0-9])`, "i");
      if (pattern.test(lowerComment)) {
        return variant;
      }
    }
    const commentTokens = new Set(
      lowerComment.split(/[^a-z0-9]+/).map((t) => t.trim()).filter(Boolean)
    );
    let bestMatch = null;
    for (const variant of cleanVariants) {
      const varTokens = variant.toLowerCase().split(/[^a-z0-9]+/).map((t) => t.trim()).filter((t) => t.length >= 2 || KNOWN_SIZE_TOKENS.has(t));
      const matchedTokens = varTokens.filter((t) => commentTokens.has(t));
      if (matchedTokens.length > 0) {
        if (!bestMatch || matchedTokens.length > bestMatch.score) {
          bestMatch = { variant, score: matchedTokens.length, matchedTokens };
        }
      }
    }
    if (bestMatch) {
      if (bestMatch.matchedTokens.length === 1) {
        const token = bestMatch.matchedTokens[0];
        const matchingVariantsCount = cleanVariants.filter(
          (v) => v.toLowerCase().split(/[^a-z0-9]+/).includes(token)
        ).length;
        if (matchingVariantsCount > 1) {
          return KNOWN_SIZE_TOKENS.has(token) ? token.toUpperCase() : titleCaseLabel(token);
        }
      }
      return bestMatch.variant;
    }
    for (const entry of FALLBACK_COLOR_LEXICON) {
      if (entry.pattern.test(lowerComment)) {
        const targetColor = entry.label.toLowerCase();
        const matching = cleanVariants.filter((v) => v.toLowerCase().includes(targetColor));
        if (matching.length === 1) return matching[0];
        if (matching.length > 1) return entry.label;
      }
    }
    return void 0;
  }
  for (const entry of FALLBACK_COLOR_LEXICON) {
    if (entry.pattern.test(lowerComment)) {
      return entry.label;
    }
  }
  return void 0;
}
function resolveProductAndVariantFromComment(commentText, products = [], postContext) {
  if (!products || products.length === 0) {
    const fallbackVariant = extractVariantFromComment(commentText, []);
    return { matchedProduct: null, matchedVariant: fallbackVariant };
  }
  const prioritizedProducts = [
    ...products.filter((p) => p.active && p.stock > 0),
    ...products.filter((p) => !(p.active && p.stock > 0))
  ];
  let matchedProduct = null;
  let matchedBy;
  const postCandidateIds = [postContext?.postId ?? "", postContext?.parentId ?? ""].filter(Boolean);
  if (postCandidateIds.length > 0) {
    matchedProduct = findProductByPostIds(postCandidateIds, prioritizedProducts);
    if (matchedProduct) matchedBy = "post_id";
  }
  if (!matchedProduct && postContext?.postCaption?.trim()) {
    matchedProduct = findMatchingCatalogProduct(
      postContext.postCaption.trim().toLowerCase(),
      prioritizedProducts
    );
    if (matchedProduct) matchedBy = "post_caption";
  }
  if (!matchedProduct && commentText.trim()) {
    matchedProduct = findMatchingCatalogProduct(
      commentText.trim().toLowerCase(),
      prioritizedProducts
    );
    if (matchedProduct) matchedBy = "comment_text";
  }
  const productColorLabels = (matchedProduct?.colors ?? []).map((c) => parseColorToken(c).label).filter(Boolean);
  const productVariants = (matchedProduct?.variants ?? []).filter(Boolean);
  let matchedVariant;
  if (productColorLabels.length > 0) {
    const matchedColor = extractVariantFromComment(commentText, productColorLabels);
    const matchedSize = productVariants.length > 0 ? extractVariantFromComment(commentText, productVariants) : void 0;
    const combined = combineOptionSelection(matchedColor, matchedSize);
    matchedVariant = combined || void 0;
  } else {
    matchedVariant = extractVariantFromComment(commentText, productVariants);
  }
  return {
    matchedProduct,
    matchedBy,
    matchedVariant
  };
}
function renderTemplate(template, vars) {
  let prepared = template;
  if (!vars.checkoutLink) {
    prepared = prepared.replace(
      /(?:order\s*&\s*pay(?:\s+directly)?\s+here|checkout\s*(?:&|and)?\s*pay(?:\s+here)?|order\s+link|checkout\s+link)\s*:?\s*\{\{checkoutLink\}\}\s*/gi,
      ""
    ).replace(/\s*Or reply in DM/gi, " Reply in DM").replace(/\s*Or reply with/gi, " Reply with");
  }
  const rendered = prepared.replace(/\{\{name\}\}/gi, vars.buyerName).replace(/\{\{storeName\}\}/gi, vars.storeName).replace(/\{\{shippingFee\}\}/gi, vars.shippingFee).replace(/\{\{shippingPolicy\}\}/gi, vars.shippingPolicy).replace(/\{\{shopLocation\}\}/gi, vars.shopLocation).replace(/\{\{shopMapUrl\}\}/gi, vars.shopMapUrl).replace(/\{\{matchedProduct\}\}/gi, vars.matchedProduct).replace(/\{\{sku\}\}/gi, vars.sku).replace(/\{\{selectedOption\}\}/gi, vars.selectedOption).replace(/\{\{availableOptions\}\}/gi, vars.availableOptions).replace(/\{\{checkoutLink\}\}/gi, vars.checkoutLink);
  return rendered.replace(/\s{2,}/g, " ").trim();
}
function stripDuplicateGreeting(text) {
  return text.replace(/^(hi|hello|namaste)\s+[^!.\n]{1,40}[!.]+[\s]*/i, "").trim();
}
function matchCommentAutoReply(commentText, senderName, config, products = [], postContext) {
  const resolution = resolveProductAndVariantFromComment(commentText, products, postContext);
  const enabled = config.enabled !== false;
  if (!enabled || !commentText.trim()) {
    return {
      matched: false,
      topics: [],
      primaryTopic: "general",
      replyText: "",
      matchedProductId: resolution.matchedProduct?.id,
      matchedProductName: resolution.matchedProduct?.name,
      matchedProductSku: resolution.matchedProduct?.sku,
      matchedVariant: resolution.matchedVariant,
      matchedBy: resolution.matchedBy
    };
  }
  const lowerText = commentText.trim().toLowerCase();
  const priceKeywords = normalizeKeywordList(config.priceKeywords, DEFAULT_PRICE_KEYWORDS, true);
  const deliveryKeywords = normalizeKeywordList(
    config.deliveryKeywords,
    DEFAULT_DELIVERY_KEYWORDS,
    true
  );
  const locationKeywords = normalizeKeywordList(
    config.locationKeywords,
    DEFAULT_LOCATION_KEYWORDS,
    true
  );
  const generalKeywords = normalizeKeywordList(config.keywords, DEFAULT_GENERAL_KEYWORDS, true);
  const matchedTopics = [];
  if (matchesKeywordList(lowerText, priceKeywords)) matchedTopics.push("price");
  if (matchesKeywordList(lowerText, deliveryKeywords)) matchedTopics.push("delivery");
  if (matchesKeywordList(lowerText, locationKeywords)) matchedTopics.push("location");
  if (matchedTopics.length === 0) {
    const generalHit = generalKeywords.length === 0 || generalKeywords.includes("*") || matchesKeywordList(lowerText, generalKeywords);
    if (generalHit) {
      matchedTopics.push("general");
    }
  }
  if (matchedTopics.length === 0) {
    return {
      matched: false,
      topics: [],
      primaryTopic: "general",
      replyText: "",
      matchedProductId: resolution.matchedProduct?.id,
      matchedProductName: resolution.matchedProduct?.name,
      matchedProductSku: resolution.matchedProduct?.sku,
      matchedVariant: resolution.matchedVariant,
      matchedBy: resolution.matchedBy
    };
  }
  const buyerName = isGenericShopperName(senderName) ? "there" : senderName.trim().split(/\s+/)[0] || "there";
  const currency = (config.currency || "USD").trim() || "USD";
  const storeName = (config.storeName || "our shop").trim() || "our shop";
  const shippingFeeText = Number(config.shippingFee) > 0 ? formatCurrencyValue(Number(config.shippingFee), currency) : "Free / standard local rate";
  const shippingPolicyText = (config.shippingPolicy || "").trim() || "Fast local courier & cash on delivery available.";
  const rawLoc = (config.shopLocation || "").trim();
  const rawMap = (config.shopMapUrl || "").trim();
  const isOnlineOnly = !rawLoc || rawLoc.toLowerCase() === "online only";
  const shopLocationText = isOnlineOnly ? "Online only (doorstep delivery)" : rawLoc;
  const shopMapUrlText = rawMap;
  const matchedProductObj = resolution.matchedProduct;
  const availableVariants = (matchedProductObj?.variants ?? []).filter(Boolean);
  const availableColorText = formatColorLabels(matchedProductObj?.colors);
  const skuLabel = matchedProductObj?.sku?.trim() || "";
  const selectedVariantLabel = resolution.matchedVariant || "";
  const optionParts = [];
  if (availableColorText) optionParts.push(`Colors: ${availableColorText}`);
  if (availableVariants.length > 0) optionParts.push(availableVariants.join(", "));
  const availableOptionsLabel = optionParts.join(" \xB7 ");
  let matchedProductText = "";
  if (matchedProductObj) {
    const skuPart = skuLabel ? ` (SKU: ${skuLabel})` : "";
    const stockPart = matchedProductObj.stock > 0 && matchedProductObj.active ? "(in stock)" : "(currently out of stock)";
    const optionPart = selectedVariantLabel ? ` Selected option: ${selectedVariantLabel}.` : availableOptionsLabel ? ` Options: ${availableOptionsLabel}.` : "";
    matchedProductText = `${matchedProductObj.name}${skuPart} is ${formatCurrencyValue(
      matchedProductObj.price,
      currency
    )} ${stockPart}.${optionPart} `;
  }
  const matchedCheckoutUrl = config.storeId?.trim() && matchedProductObj?.id?.trim() ? buildProductCheckoutUrl({
    origin: config.appOrigin?.trim() || "",
    storeId: config.storeId,
    productId: matchedProductObj.id,
    variant: selectedVariantLabel || void 0
  }) : "";
  const baseVars = {
    buyerName,
    storeName,
    shippingFee: shippingFeeText,
    shippingPolicy: shippingPolicyText,
    shopLocation: shopLocationText,
    shopMapUrl: shopMapUrlText,
    matchedProduct: matchedProductText,
    sku: skuLabel,
    selectedOption: selectedVariantLabel || "Standard",
    availableOptions: availableOptionsLabel || "Standard",
    checkoutLink: matchedCheckoutUrl
  };
  let templateHadCheckoutTag = false;
  const sections = [];
  for (const topic of matchedTopics) {
    let rawTpl = DEFAULT_GENERAL_TEMPLATE;
    if (topic === "price") {
      rawTpl = (config.priceTemplate || "").trim() || DEFAULT_PRICE_TEMPLATE;
    } else if (topic === "delivery") {
      rawTpl = (config.deliveryTemplate || "").trim() || DEFAULT_DELIVERY_TEMPLATE;
    } else if (topic === "location") {
      rawTpl = (config.locationTemplate || "").trim() || DEFAULT_LOCATION_TEMPLATE;
    } else {
      rawTpl = (config.template || "").trim() || DEFAULT_GENERAL_TEMPLATE;
    }
    if (/\{\{checkoutLink\}\}/i.test(rawTpl)) {
      templateHadCheckoutTag = true;
    }
    const topicVars = {
      ...baseVars,
      shopLocation: topic === "location" && shopMapUrlText && !isOnlineOnly && !/\{\{shopMapUrl\}\}/i.test(rawTpl) ? `${shopLocationText} \xB7 Map: ${shopMapUrlText}` : shopLocationText
    };
    let rendered = renderTemplate(rawTpl, topicVars);
    if (sections.length > 0) {
      const withoutGreeting = stripDuplicateGreeting(rendered);
      if (withoutGreeting) rendered = withoutGreeting;
    }
    if (rendered && !sections.includes(rendered)) {
      sections.push(rendered);
    }
  }
  const wantsAutoCheckoutAppend = Boolean(matchedCheckoutUrl) && Boolean(matchedProductObj?.active) && Number(matchedProductObj?.stock ?? 0) > 0 && !templateHadCheckoutTag && matchedTopics.some((t) => t === "price" || t === "general" || t === "delivery");
  const MAX_AUTO_REPLY_CHARS = 980;
  let linkLine = "";
  if (wantsAutoCheckoutAppend) {
    const candidateLinkLine = `Order & pay directly: ${matchedCheckoutUrl}`;
    if (!sections.some((s) => s.includes(matchedCheckoutUrl))) {
      linkLine = candidateLinkLine;
    }
  }
  let bodyText = sections.join("\n\n");
  if (linkLine) {
    const sepLen = bodyText ? 2 : 0;
    const budgetForBody = Math.max(0, MAX_AUTO_REPLY_CHARS - linkLine.length - sepLen);
    if (bodyText.length > budgetForBody) {
      bodyText = budgetForBody > 1 ? bodyText.slice(0, budgetForBody - 1).trimEnd() + "\u2026" : "";
    }
    bodyText = bodyText ? `${bodyText}

${linkLine}` : linkLine;
  } else if (bodyText.length > MAX_AUTO_REPLY_CHARS) {
    bodyText = bodyText.slice(0, MAX_AUTO_REPLY_CHARS - 1).trimEnd() + "\u2026";
  }
  const replyText = bodyText.slice(0, MAX_AUTO_REPLY_CHARS);
  return {
    matched: Boolean(replyText),
    topics: matchedTopics,
    primaryTopic: matchedTopics[0],
    replyText,
    matchedProductId: matchedProductObj?.id,
    matchedProductName: matchedProductObj?.name,
    matchedProductSku: skuLabel || void 0,
    matchedVariant: resolution.matchedVariant,
    matchedCheckoutUrl: matchedCheckoutUrl || void 0,
    matchedBy: resolution.matchedBy
  };
}

// server/metaOAuth.ts
var STATE_TTL_MS = 10 * 60 * 1e3;
var MAX_PENDING_STATES = 1e3;
var SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
var MAX_SESSIONS = 5e3;
var DEFAULT_TRIGGER_CONFIG = DEFAULT_COMMENT_TRIGGER_CONFIG;
var RUNTIME_CACHE_PATH = path2.resolve(process.cwd(), ".meta-runtime.json");
var globalStore = globalThis;
var pendingStates = globalStore.__metaOAuthPendingStates ??= /* @__PURE__ */ new Map();
var pendingCallbacks = globalStore.__metaOAuthPendingCallbacks ??= /* @__PURE__ */ new Map();
var sessions = globalStore.__metaOAuthSessions ??= /* @__PURE__ */ new Map();
var waSessions = globalStore.__waOAuthSessions ??= /* @__PURE__ */ new Map();
var connectedPagesByStore = globalStore.__metaConnectedPagesByStore ??= /* @__PURE__ */ new Map();
var storeIdByPageId = globalStore.__metaStoreIdByPageId ??= /* @__PURE__ */ new Map();
var triggerConfigsByStore = globalStore.__metaTriggerConfigsByStore ??= /* @__PURE__ */ new Map();
var storeProductsByStore = globalStore.__metaStoreProductsByStore ??= /* @__PURE__ */ new Map();
var pendingCommentBySender = globalStore.__metaPendingCommentBySender ??= /* @__PURE__ */ new Map();
var waAccountsByStore = globalStore.__waAccountsByStore ??= /* @__PURE__ */ new Map();
var waStoreIdByPhoneId = globalStore.__waStoreIdByPhoneId ??= /* @__PURE__ */ new Map();
var esewaConfigsByStore = globalStore.__esewaConfigsByStore ??= /* @__PURE__ */ new Map();
var khaltiConfigsByStore = globalStore.__khaltiConfigsByStore ??= /* @__PURE__ */ new Map();
var diagnosticsByStore = globalStore.__metaDiagnosticsByStore ??= /* @__PURE__ */ new Map();
var knownStoreIds = globalStore.__knownStoreIds ??= /* @__PURE__ */ new Set();
function cleanMetaEnv(raw, varName) {
  let val = (raw ?? "").trim();
  if (varName && val.startsWith(`${varName}=`)) {
    val = val.slice(varName.length + 1).trim();
  }
  if (val.startsWith('"') && val.endsWith('"') || val.startsWith("'") && val.endsWith("'")) {
    val = val.slice(1, -1).trim();
  }
  if (/^(MY_|YOUR_|REPLACE_)/i.test(val) || /^<[^>]+>$/.test(val)) {
    return "";
  }
  return val;
}
var LOCAL_SEAL_KEY_PATH = path2.resolve(process.cwd(), ".runtime-seal.key");
function getOrCreateDevSealKey() {
  if (process.env["NODE_ENV"] === "production") {
    return null;
  }
  try {
    if (fs2.existsSync(LOCAL_SEAL_KEY_PATH)) {
      const hex = fs2.readFileSync(LOCAL_SEAL_KEY_PATH, "utf8").trim();
      if (/^[a-f0-9]{64}$/i.test(hex)) {
        return Buffer.from(hex, "hex");
      }
    }
    const generated = crypto2.randomBytes(32);
    fs2.writeFileSync(LOCAL_SEAL_KEY_PATH, generated.toString("hex"), {
      encoding: "utf8",
      mode: 384
    });
    return generated;
  } catch {
    return null;
  }
}
function isUsingExplicitEncryptionKey() {
  return Boolean(
    cleanMetaEnv(process.env["META_TOKEN_ENCRYPTION_KEY"], "META_TOKEN_ENCRYPTION_KEY")
  );
}
function isLocalRuntimeCacheEnabled() {
  return (process.env["DISABLE_LOCAL_RUNTIME_CACHE"] || "").trim().toLowerCase() !== "true";
}
function getServerSealingKey() {
  const rawSecret = cleanMetaEnv(process.env["META_TOKEN_ENCRYPTION_KEY"], "META_TOKEN_ENCRYPTION_KEY") || cleanMetaEnv(process.env["SESSION_SECRET"], "SESSION_SECRET") || cleanMetaEnv(process.env["OAUTH_STATE_SECRET"], "OAUTH_STATE_SECRET") || cleanMetaEnv(process.env["META_APP_SECRET"], "META_APP_SECRET") || "";
  if (rawSecret) {
    return crypto2.createHash("sha256").update(rawSecret, "utf8").digest();
  }
  return getOrCreateDevSealKey();
}
function getRuntimeEncryptionKey() {
  const rawSecret = cleanMetaEnv(process.env["META_TOKEN_ENCRYPTION_KEY"], "META_TOKEN_ENCRYPTION_KEY") || cleanMetaEnv(process.env["META_APP_SECRET"], "META_APP_SECRET") || "";
  if (rawSecret) {
    return crypto2.createHash("sha256").update(rawSecret, "utf8").digest();
  }
  return getOrCreateDevSealKey();
}
function encryptTokenValue(plaintext) {
  const key = getRuntimeEncryptionKey();
  if (!key || !plaintext) return "";
  const iv = crypto2.randomBytes(12);
  const cipher = crypto2.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}
function decryptTokenValue(stored) {
  if (!stored || !stored.startsWith("enc:v1:")) return "";
  const key = getRuntimeEncryptionKey();
  if (!key) return "";
  const parts = stored.split(":");
  if (parts.length !== 5) return "";
  try {
    const iv = Buffer.from(parts[2], "hex");
    const tag = Buffer.from(parts[3], "hex");
    const ciphertext = Buffer.from(parts[4], "hex");
    const decipher = crypto2.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}
function sealConnectedMetaPages(pages) {
  const key = getRuntimeEncryptionKey();
  if (!key || !Array.isArray(pages) || pages.length === 0) return "";
  const cleanList = pages.filter((p) => Boolean(p?.pageId && p?.pageAccessToken));
  if (cleanList.length === 0) return "";
  const payload = JSON.stringify(
    cleanList.map((p) => ({
      pageId: p.pageId,
      pageName: p.pageName,
      pageAccessToken: p.pageAccessToken,
      igAccountId: p.igAccountId || "",
      igUsername: p.igUsername || ""
    }))
  );
  return encryptTokenValue(payload);
}
function sealConnectedMetaPage(page) {
  if (!page) return "";
  return sealConnectedMetaPages([page]);
}
function unsealConnectedMetaPages(sealed) {
  if (!sealed || typeof sealed !== "string" || !sealed.startsWith("enc:v1:")) {
    return [];
  }
  const plaintext = decryptTokenValue(sealed);
  if (!plaintext) return [];
  try {
    const parsed = JSON.parse(plaintext);
    if (Array.isArray(parsed)) {
      const list = [];
      for (const item of parsed) {
        if (item?.pageId && item?.pageAccessToken) {
          list.push({
            pageId: String(item.pageId),
            pageName: String(item.pageName || "Facebook Page").slice(0, 120),
            pageAccessToken: String(item.pageAccessToken),
            igAccountId: String(item.igAccountId || ""),
            igUsername: String(item.igUsername || "")
          });
        }
      }
      return list;
    }
    if (parsed && typeof parsed === "object" && parsed.pageId && parsed.pageAccessToken) {
      return [
        {
          pageId: String(parsed.pageId),
          pageName: String(parsed.pageName || "Facebook Page").slice(0, 120),
          pageAccessToken: String(parsed.pageAccessToken),
          igAccountId: String(parsed.igAccountId || ""),
          igUsername: String(parsed.igUsername || "")
        }
      ];
    }
    return [];
  } catch {
    return [];
  }
}
function sealConnectedWhatsApp(wa) {
  const key = getRuntimeEncryptionKey();
  if (!key || !wa?.phoneNumberId || !wa?.accessToken) return "";
  const payload = JSON.stringify({
    phoneNumberId: wa.phoneNumberId,
    wabaId: wa.wabaId || "",
    wabaName: wa.wabaName || "",
    displayPhone: wa.displayPhone || "",
    verifiedName: wa.verifiedName || "",
    accessToken: wa.accessToken
  });
  return encryptTokenValue(payload);
}
function getEsewaSealingKey() {
  return getServerSealingKey();
}
function sealConnectedEsewa(cfg) {
  if (!cfg?.productCode || !cfg?.secretKey) return "";
  const key = getEsewaSealingKey();
  if (!key) return "";
  const payload = JSON.stringify({
    env: cfg.env === "live" ? "live" : "sandbox",
    productCode: cfg.productCode.trim().slice(0, 80),
    secretKey: cfg.secretKey.trim()
  });
  const iv = crypto2.randomBytes(12);
  const cipher = crypto2.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `esw:v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}
function unsealConnectedEsewa(sealed) {
  if (!sealed || typeof sealed !== "string" || !sealed.startsWith("esw:v1:")) {
    return null;
  }
  const key = getEsewaSealingKey();
  if (!key) return null;
  const parts = sealed.split(":");
  if (parts.length !== 5) return null;
  try {
    const iv = Buffer.from(parts[2], "hex");
    const tag = Buffer.from(parts[3], "hex");
    const ciphertext = Buffer.from(parts[4], "hex");
    const decipher = crypto2.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plaintext);
    if (!parsed?.productCode || !parsed?.secretKey) return null;
    return {
      env: parsed.env === "live" ? "live" : "sandbox",
      productCode: String(parsed.productCode).trim().slice(0, 80),
      secretKey: String(parsed.secretKey).trim()
    };
  } catch {
    return null;
  }
}
function sealConnectedKhalti(cfg) {
  if (!cfg?.secretKey) return "";
  const key = getEsewaSealingKey();
  if (!key) return "";
  const payload = JSON.stringify({
    env: cfg.env === "live" ? "live" : "sandbox",
    publicKey: (cfg.publicKey || "").trim().slice(0, 120),
    merchantId: (cfg.merchantId || "").trim().slice(0, 80),
    secretKey: cfg.secretKey.trim()
  });
  const iv = crypto2.randomBytes(12);
  const cipher = crypto2.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `kht:v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}
function unsealConnectedKhalti(sealed) {
  if (!sealed || typeof sealed !== "string" || !sealed.startsWith("kht:v1:")) {
    return null;
  }
  const key = getEsewaSealingKey();
  if (!key) return null;
  const parts = sealed.split(":");
  if (parts.length !== 5) return null;
  try {
    const iv = Buffer.from(parts[2], "hex");
    const tag = Buffer.from(parts[3], "hex");
    const ciphertext = Buffer.from(parts[4], "hex");
    const decipher = crypto2.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plaintext);
    if (!parsed?.secretKey) return null;
    return {
      env: parsed.env === "live" ? "live" : "sandbox",
      publicKey: String(parsed.publicKey || "").trim().slice(0, 120),
      merchantId: String(parsed.merchantId || "").trim().slice(0, 80),
      secretKey: String(parsed.secretKey).trim()
    };
  } catch {
    return null;
  }
}
function unsealConnectedWhatsApp(sealed) {
  if (!sealed || typeof sealed !== "string" || !sealed.startsWith("enc:v1:")) {
    return null;
  }
  const plaintext = decryptTokenValue(sealed);
  if (!plaintext) return null;
  try {
    const parsed = JSON.parse(plaintext);
    if (!parsed?.phoneNumberId || !parsed?.accessToken) return null;
    return {
      phoneNumberId: String(parsed.phoneNumberId),
      wabaId: String(parsed.wabaId || ""),
      wabaName: String(parsed.wabaName || "").slice(0, 120),
      displayPhone: String(parsed.displayPhone || "").slice(0, 40),
      verifiedName: String(parsed.verifiedName || "WhatsApp Business").slice(0, 120),
      accessToken: String(parsed.accessToken)
    };
  } catch {
    return null;
  }
}
function loadRuntimeCacheOnce() {
  if (globalStore.__metaRuntimeLoaded) return;
  globalStore.__metaRuntimeLoaded = true;
  if (!isLocalRuntimeCacheEnabled()) return;
  try {
    if (!fs2.existsSync(RUNTIME_CACHE_PATH)) return;
    const raw = fs2.readFileSync(RUNTIME_CACHE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed.connectedPages && typeof parsed.connectedPages === "object") {
      for (const [storeId, pageVal] of Object.entries(parsed.connectedPages)) {
        const rawList = Array.isArray(pageVal) ? pageVal : pageVal ? [pageVal] : [];
        const decList = [];
        for (const page of rawList) {
          const decryptedToken = decryptTokenValue(page?.pageAccessToken || "");
          if (storeId && page?.pageId && decryptedToken) {
            decList.push({
              ...page,
              pageAccessToken: decryptedToken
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
    if (parsed.triggerConfigs && typeof parsed.triggerConfigs === "object") {
      for (const [storeId, cfg] of Object.entries(parsed.triggerConfigs)) {
        if (storeId && cfg && typeof cfg === "object") {
          knownStoreIds.add(storeId);
          triggerConfigsByStore.set(storeId, normalizeTriggerConfig(cfg));
        }
      }
    }
    if (parsed.storeProducts && typeof parsed.storeProducts === "object") {
      for (const [storeId, prods] of Object.entries(parsed.storeProducts)) {
        if (storeId && Array.isArray(prods)) {
          knownStoreIds.add(storeId);
          storeProductsByStore.set(storeId, normalizeCatalogProducts(prods));
        }
      }
    }
    if (parsed.whatsAppAccounts && typeof parsed.whatsAppAccounts === "object") {
      for (const [storeId, wa] of Object.entries(parsed.whatsAppAccounts)) {
        const decryptedToken = decryptTokenValue(wa?.accessToken || "");
        if (storeId && wa?.phoneNumberId && decryptedToken) {
          knownStoreIds.add(storeId);
          waAccountsByStore.set(storeId, {
            ...wa,
            accessToken: decryptedToken
          });
          waStoreIdByPhoneId.set(wa.phoneNumberId, storeId);
        }
      }
    }
    if (parsed.esewaConfigs && typeof parsed.esewaConfigs === "object") {
      for (const [storeId, cfg] of Object.entries(parsed.esewaConfigs)) {
        const decryptedSecret = decryptTokenValue(cfg?.secretKey || "");
        if (storeId && cfg?.productCode && decryptedSecret) {
          knownStoreIds.add(storeId);
          esewaConfigsByStore.set(storeId, {
            env: cfg.env === "live" ? "live" : "sandbox",
            productCode: String(cfg.productCode).trim().slice(0, 80),
            secretKey: decryptedSecret
          });
        }
      }
    }
    if (parsed.khaltiConfigs && typeof parsed.khaltiConfigs === "object") {
      for (const [storeId, cfg] of Object.entries(parsed.khaltiConfigs)) {
        const decryptedSecret = decryptTokenValue(cfg?.secretKey || "");
        if (storeId && decryptedSecret) {
          knownStoreIds.add(storeId);
          khaltiConfigsByStore.set(storeId, {
            env: cfg.env === "live" ? "live" : "sandbox",
            publicKey: String(cfg.publicKey || "").trim().slice(0, 120),
            merchantId: String(cfg.merchantId || "").trim().slice(0, 80),
            secretKey: decryptedSecret
          });
        }
      }
    }
    if (parsed.diagnostics && typeof parsed.diagnostics === "object") {
      for (const [storeId, diag] of Object.entries(parsed.diagnostics)) {
        if (storeId && diag && typeof diag.detail === "string") {
          knownStoreIds.add(storeId);
          diagnosticsByStore.set(storeId, {
            at: String(diag.at || ""),
            status: String(diag.status || "info").slice(0, 24),
            detail: String(diag.detail).slice(0, 400)
          });
        }
      }
    }
    if (parsed.oauthSessions && typeof parsed.oauthSessions === "object") {
      const now = Date.now();
      for (const [sid, session] of Object.entries(parsed.oauthSessions)) {
        if (!sid || !session || typeof session.expiresAt !== "number" || session.expiresAt <= now) {
          continue;
        }
        const userAccessToken = decryptTokenValue(session.userAccessToken || "");
        if (!userAccessToken || !session.uid || !session.storeId || !Array.isArray(session.pages)) {
          continue;
        }
        const pages = [];
        for (const p of session.pages) {
          const pageAccessToken = decryptTokenValue(p?.pageAccessToken || "");
          if (p?.pageId && pageAccessToken) {
            pages.push({
              ...p,
              pageAccessToken
            });
          }
        }
        sessions.set(sid, {
          uid: String(session.uid),
          storeId: String(session.storeId),
          userAccessToken,
          pages,
          discovery: sanitizeMetaDiscoverySummary(session.discovery),
          expiresAt: session.expiresAt
        });
      }
    }
    if (parsed.waOAuthSessions && typeof parsed.waOAuthSessions === "object") {
      const now = Date.now();
      for (const [sid, session] of Object.entries(parsed.waOAuthSessions)) {
        if (!sid || !session || typeof session.expiresAt !== "number" || session.expiresAt <= now) {
          continue;
        }
        const userAccessToken = decryptTokenValue(session.userAccessToken || "");
        if (!userAccessToken || !session.uid || !session.storeId || !Array.isArray(session.phones)) {
          continue;
        }
        const phones = [];
        for (const ph of session.phones) {
          const accessToken = decryptTokenValue(ph?.accessToken || "");
          if (ph?.phoneNumberId && accessToken) {
            phones.push({
              ...ph,
              accessToken
            });
          }
        }
        waSessions.set(sid, {
          uid: String(session.uid),
          storeId: String(session.storeId),
          userAccessToken,
          phones,
          expiresAt: session.expiresAt
        });
      }
    }
  } catch {
  }
}
function persistRuntimeCache() {
  try {
    const encryptedPages = {};
    for (const [storeId, pageVal] of connectedPagesByStore.entries()) {
      const list = Array.isArray(pageVal) ? pageVal : pageVal ? [pageVal] : [];
      const encList = [];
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
    const encryptedWa = {};
    for (const [storeId, wa] of waAccountsByStore.entries()) {
      const enc = encryptTokenValue(wa.accessToken);
      if (enc) {
        encryptedWa[storeId] = { ...wa, accessToken: enc };
      }
    }
    const encryptedEsewa = {};
    for (const [storeId, cfg] of esewaConfigsByStore.entries()) {
      const enc = encryptTokenValue(cfg.secretKey);
      if (enc) {
        encryptedEsewa[storeId] = { ...cfg, secretKey: enc };
      }
    }
    const encryptedKhalti = {};
    for (const [storeId, cfg] of khaltiConfigsByStore.entries()) {
      const enc = encryptTokenValue(cfg.secretKey);
      if (enc) {
        encryptedKhalti[storeId] = { ...cfg, secretKey: enc };
      }
    }
    const now = Date.now();
    const encryptedOAuthSessions = {};
    for (const [sid, session] of sessions.entries()) {
      if (session.expiresAt <= now) continue;
      const encUserToken = encryptTokenValue(session.userAccessToken);
      if (!encUserToken) continue;
      const encPages = [];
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
        ...session.discovery ? { discovery: sanitizeMetaDiscoverySummary(session.discovery) } : {},
        expiresAt: session.expiresAt
      };
    }
    const encryptedWaSessions = {};
    for (const [sid, session] of waSessions.entries()) {
      if (session.expiresAt <= now) continue;
      const encUserToken = encryptTokenValue(session.userAccessToken);
      if (!encUserToken) continue;
      const encPhones = [];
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
        expiresAt: session.expiresAt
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
      waOAuthSessions: encryptedWaSessions
    };
    if (!isLocalRuntimeCacheEnabled()) {
      return;
    }
    const tmpPath = `${RUNTIME_CACHE_PATH}.tmp.${process.pid}`;
    fs2.writeFileSync(tmpPath, JSON.stringify(payload), { encoding: "utf8", mode: 384 });
    fs2.renameSync(tmpPath, RUNTIME_CACHE_PATH);
  } catch {
  }
}
function setStoreDiagnosticRecord(storeId, entry) {
  const cleanId = (storeId ?? "").trim();
  if (!cleanId) return;
  knownStoreIds.add(cleanId);
  diagnosticsByStore.set(cleanId, {
    at: String(entry.at || (/* @__PURE__ */ new Date()).toISOString()),
    status: String(entry.status || "info").slice(0, 24),
    detail: String(entry.detail || "").slice(0, 400)
  });
  persistRuntimeCache();
}
function getStoreDiagnosticRecord(storeId) {
  if (!storeId) return null;
  return diagnosticsByStore.get(storeId) ?? null;
}
function sanitizeMetaDiscoverySummary(raw) {
  if (!raw || typeof raw !== "object") return void 0;
  const authorizedIgAccounts = Array.isArray(raw.authorizedIgAccounts) ? raw.authorizedIgAccounts.filter((ig) => ig && typeof ig.id === "string" && ig.id.trim()).slice(0, 15).map((ig) => ({
    id: String(ig.id).trim().slice(0, 48),
    username: typeof ig.username === "string" ? ig.username.trim().slice(0, 80) : ""
  })) : [];
  const skippedPages = Array.isArray(raw.skippedPages) ? raw.skippedPages.filter((sp) => sp && typeof sp.pageId === "string" && sp.pageId.trim()).slice(0, 25).map((sp) => ({
    pageId: String(sp.pageId).trim().slice(0, 48),
    ...sp.pageName ? { pageName: String(sp.pageName).trim().slice(0, 80) } : {},
    reason: String(sp.reason || "Meta did not return this Page.").trim().slice(0, 240)
  })) : [];
  const grantedScopes = Array.isArray(raw.grantedScopes) ? Array.from(
    new Set(
      raw.grantedScopes.filter((s) => typeof s === "string" && /^[a-z0-9_]{2,64}$/i.test(s.trim())).map((s) => s.trim().slice(0, 64))
    )
  ).slice(0, 40) : void 0;
  return {
    authorizedPageCount: typeof raw.authorizedPageCount === "number" && Number.isFinite(raw.authorizedPageCount) ? Math.max(0, Math.floor(raw.authorizedPageCount)) : 0,
    returnedPageCount: typeof raw.returnedPageCount === "number" && Number.isFinite(raw.returnedPageCount) ? Math.max(0, Math.floor(raw.returnedPageCount)) : 0,
    authorizedIgAccounts,
    skippedPages,
    ...raw.businessCheckNote ? { businessCheckNote: String(raw.businessCheckNote).trim().slice(0, 300) } : {},
    ...grantedScopes ? { grantedScopes } : {},
    ...typeof raw.usingLoginConfigId === "boolean" ? { usingLoginConfigId: raw.usingLoginConfigId } : {},
    checkedAt: String(raw.checkedAt || (/* @__PURE__ */ new Date()).toISOString()).slice(0, 40)
  };
}
loadRuntimeCacheOnce();
var STATE_COOKIE_NAME = "oauth_state_nonce";
var SESSION_COOKIE_NAME = "oauth_session";
var WA_SESSION_COOKIE_NAME = "wa_oauth_session";
function registerKnownStore(storeId) {
  const clean = (storeId ?? "").trim();
  if (clean) knownStoreIds.add(clean);
}
function getCanonicalDomainSource() {
  const pub = cleanMetaEnv(process.env["PUBLIC_APP_URL"], "PUBLIC_APP_URL");
  if (/^https?:\/\//i.test(pub)) return "PUBLIC_APP_URL";
  const app = cleanMetaEnv(process.env["APP_URL"], "APP_URL");
  if (/^https?:\/\//i.test(app)) return "APP_URL";
  return "localhost";
}
function getAppUrl() {
  const pub = cleanMetaEnv(process.env["PUBLIC_APP_URL"], "PUBLIC_APP_URL");
  const app = cleanMetaEnv(process.env["APP_URL"], "APP_URL");
  const chosen = /^https?:\/\//i.test(pub) ? pub : /^https?:\/\//i.test(app) ? app : "http://localhost:3000";
  return chosen.replace(/\/+$/, "");
}
function getExpectedOrigin() {
  return new URL(getAppUrl()).origin;
}
function getTrustedOrigins() {
  const raw = (process.env["TRUSTED_ORIGINS"] ?? "").trim();
  const out = /* @__PURE__ */ new Set([getExpectedOrigin()]);
  if (raw) {
    for (const part of raw.split(",")) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      try {
        const parsed = new URL(cleaned);
        if (parsed.protocol === "https:" || parsed.protocol === "http:") {
          out.add(parsed.origin);
        }
      } catch {
      }
    }
  }
  return Array.from(out);
}
function isAllowedRequestOrigin(originHeader, hostHeader) {
  if (!originHeader) return false;
  if (getTrustedOrigins().includes(originHeader)) return true;
  if (hostHeader && /^[a-z0-9.-]+(?::\d+)?$/i.test(hostHeader)) {
    return originHeader === `https://${hostHeader}` || originHeader === `http://${hostHeader}`;
  }
  return false;
}
function getRedirectUri(callbackPath = "/auth/callback") {
  return `${getAppUrl()}${callbackPath}`;
}
function sha256Hex(value) {
  return crypto2.createHash("sha256").update(value, "utf8").digest("hex");
}
function createOAuthState(uid, storeId, flow = "meta") {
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
  const state = crypto2.randomBytes(32).toString("hex");
  const nonce = crypto2.randomBytes(32).toString("hex");
  const exchangeSecret = crypto2.randomBytes(32).toString("hex");
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    exchangeSecretHash: sha256Hex(exchangeSecret),
    uid,
    storeId,
    flow,
    expiresAt: now + STATE_TTL_MS
  });
  return { state, nonce, exchangeSecret };
}
function peekOAuthState(incomingState) {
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
function savePendingOAuthCallback(state, entry) {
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
    expiresAt: now + STATE_TTL_MS
  });
}
function pollOrConsumeOAuthExchange(incomingState, uid, storeId, exchangeSecret, directCode) {
  if (!incomingState || !uid || !storeId) return { status: "invalid" };
  const entry = pendingStates.get(incomingState);
  const cb = pendingCallbacks.get(incomingState);
  const now = Date.now();
  const matchesExchangeSecret = (expectedHash) => {
    if (!exchangeSecret || !expectedHash) return false;
    const expectedBuf = Buffer.from(expectedHash, "utf8");
    const actualBuf = Buffer.from(sha256Hex(exchangeSecret), "utf8");
    return expectedBuf.length === actualBuf.length && crypto2.timingSafeEqual(expectedBuf, actualBuf);
  };
  if (!entry) {
    if (cb && cb.expiresAt > now && cb.uid === uid && cb.storeId === storeId) {
      if (cb.exchangeSecretHash && !matchesExchangeSecret(cb.exchangeSecretHash)) {
        return { status: "invalid" };
      }
      if (cb.inProgress) {
        return { status: "pending", flow: cb.flow };
      }
      if (cb.completed) {
        pendingCallbacks.delete(incomingState);
        return { status: "already_completed", flow: cb.flow };
      }
      if (cb.error) {
        pendingCallbacks.delete(incomingState);
        return { status: "error", flow: cb.flow, error: cb.error };
      }
    }
    return { status: "invalid" };
  }
  if (entry.expiresAt <= now) {
    pendingStates.delete(incomingState);
    pendingCallbacks.delete(incomingState);
    return { status: "invalid" };
  }
  if (entry.uid !== uid || entry.storeId !== storeId) {
    return { status: "invalid" };
  }
  if (!matchesExchangeSecret(entry.exchangeSecretHash)) {
    return { status: "invalid" };
  }
  const code = (directCode ?? cb?.code ?? "").trim();
  const cbError = cb?.error;
  if (!code && !cbError) {
    return { status: "pending", flow: entry.flow };
  }
  pendingStates.delete(incomingState);
  pendingCallbacks.delete(incomingState);
  if (cbError && !code) {
    return { status: "error", flow: entry.flow, error: cbError };
  }
  return { status: "ready", flow: entry.flow, code };
}
function consumeOAuthState(incomingState, cookieNonce) {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState);
  pendingCallbacks.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false };
  const expectedBuf = Buffer.from(entry.nonceHash, "utf8");
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), "utf8");
  const valid = expectedBuf.length === actualBuf.length && crypto2.timingSafeEqual(expectedBuf, actualBuf);
  return valid ? {
    valid: true,
    uid: entry.uid,
    storeId: entry.storeId,
    flow: entry.flow,
    exchangeSecretHash: entry.exchangeSecretHash
  } : { valid: false };
}
function saveOAuthSession(sessionId, entry) {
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
function getOAuthSession(sessionId) {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}
function getLatestOAuthSessionForUser(uid, storeId) {
  const now = Date.now();
  let latest = null;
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
function deleteOAuthSessionsForUser(uid, storeId) {
  let changed = false;
  for (const [sid, session] of sessions.entries()) {
    if (session.uid === uid && session.storeId === storeId) {
      sessions.delete(sid);
      changed = true;
    }
  }
  for (const [state, pending] of pendingStates.entries()) {
    if (pending.uid === uid && pending.storeId === storeId && pending.flow === "meta") {
      pendingStates.delete(state);
      pendingCallbacks.delete(state);
    }
  }
  for (const [state, cb] of pendingCallbacks.entries()) {
    if (cb.uid === uid && cb.storeId === storeId && cb.flow === "meta") {
      pendingCallbacks.delete(state);
    }
  }
  if (changed) {
    persistRuntimeCache();
  }
}
function saveWaOAuthSession(sessionId, entry) {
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
function getWaOAuthSession(sessionId) {
  if (!sessionId) return null;
  const entry = waSessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    waSessions.delete(sessionId);
    return null;
  }
  return entry;
}
function getLatestWaOAuthSessionForUser(uid, storeId) {
  const now = Date.now();
  let latest = null;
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
function deleteWaOAuthSession(sessionId) {
  if (sessionId && waSessions.delete(sessionId)) {
    persistRuntimeCache();
  }
}
function deleteWaOAuthSessionsForUser(uid, storeId) {
  let changed = false;
  for (const [sid, session] of waSessions.entries()) {
    if (session.uid === uid && session.storeId === storeId) {
      waSessions.delete(sid);
      changed = true;
    }
  }
  for (const [state, pending] of pendingStates.entries()) {
    if (pending.uid === uid && pending.storeId === storeId && pending.flow === "whatsapp") {
      pendingStates.delete(state);
      pendingCallbacks.delete(state);
    }
  }
  for (const [state, cb] of pendingCallbacks.entries()) {
    if (cb.uid === uid && cb.storeId === storeId && cb.flow === "whatsapp") {
      pendingCallbacks.delete(state);
    }
  }
  if (changed) {
    persistRuntimeCache();
  }
}
function bindStoreConnectedPages(storeId, pages) {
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
function bindStoreConnectedPage(storeId, page) {
  const current = getStoreConnectedPages(storeId);
  const filtered = current.filter((p) => p.pageId !== page.pageId);
  bindStoreConnectedPages(storeId, [...filtered, page]);
}
function unbindStoreConnectedPage(storeId, pageId) {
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
function getStoreConnectedPages(storeId) {
  if (!storeId) return [];
  const existing = connectedPagesByStore.get(storeId);
  if (!existing) return [];
  return Array.isArray(existing) ? existing : [existing];
}
function getStoreConnectedPage(storeId) {
  const list = getStoreConnectedPages(storeId);
  return list.length > 0 ? list[0] : null;
}
function getAllStoreConnectedPageEntries() {
  const out = [];
  for (const [storeId, entry] of connectedPagesByStore.entries()) {
    const pages = Array.isArray(entry) ? entry : entry ? [entry] : [];
    if (pages.length > 0) {
      out.push({ storeId, pages });
    }
  }
  return out;
}
function resolveStoreIdByEntityId(entityId) {
  if (entityId) {
    const exact = storeIdByPageId.get(entityId);
    if (exact) return exact;
  }
  return void 0;
}
function resolveMetaPageToken(storeId, pageId, channel) {
  const pages = getStoreConnectedPages(storeId);
  if (pageId) {
    const match = pages.find((p) => p.pageId === pageId || p.igAccountId === pageId);
    if (match?.pageAccessToken) return match.pageAccessToken;
  }
  if (channel === "instagram") {
    const igLinked = pages.find((p) => Boolean(p.igAccountId) && Boolean(p.pageAccessToken));
    if (igLinked?.pageAccessToken) return igLinked.pageAccessToken;
  }
  const bound = getStoreConnectedPage(storeId);
  if (bound?.pageAccessToken) return bound.pageAccessToken;
  return "";
}
function resolveMetaPageTokenByEntityId(entityId, channel) {
  if (entityId) {
    const storeId = storeIdByPageId.get(entityId);
    if (storeId) {
      const pages = getStoreConnectedPages(storeId);
      const match = pages.find((p) => p.pageId === entityId || p.igAccountId === entityId);
      if (match?.pageAccessToken) return match.pageAccessToken;
      if (channel === "instagram") {
        const igLinked = pages.find((p) => Boolean(p.igAccountId) && Boolean(p.pageAccessToken));
        if (igLinked?.pageAccessToken) return igLinked.pageAccessToken;
      }
      if (pages[0]?.pageAccessToken) return pages[0].pageAccessToken;
    }
  }
  return "";
}
function resolveMetaPageId(storeId, entityId, channel) {
  if (entityId) {
    const resolvedStore = storeIdByPageId.get(entityId);
    if (resolvedStore) {
      const pages2 = getStoreConnectedPages(resolvedStore);
      const match = pages2.find((p) => p.pageId === entityId || p.igAccountId === entityId);
      if (match?.pageId) return match.pageId;
    }
  }
  const pages = getStoreConnectedPages(storeId);
  if (entityId) {
    const directMatch = pages.find((p) => p.pageId === entityId || p.igAccountId === entityId);
    if (directMatch?.pageId) return directMatch.pageId;
  }
  if (channel === "instagram") {
    const igLinked = pages.find((p) => Boolean(p.igAccountId) && Boolean(p.pageId));
    if (igLinked?.pageId) return igLinked.pageId;
  }
  const bound = getStoreConnectedPage(storeId);
  if (bound?.pageId) return bound.pageId;
  return void 0;
}
function resolveMetaIgAccountId(storeId, entityId) {
  if (entityId) {
    const resolvedStore = storeIdByPageId.get(entityId);
    if (resolvedStore) {
      const pages2 = getStoreConnectedPages(resolvedStore);
      const match = pages2.find((p) => p.pageId === entityId || p.igAccountId === entityId);
      if (match?.igAccountId) return match.igAccountId;
    }
  }
  const pages = getStoreConnectedPages(storeId);
  if (entityId) {
    const directMatch = pages.find((p) => p.pageId === entityId || p.igAccountId === entityId);
    if (directMatch?.igAccountId) return directMatch.igAccountId;
  }
  const igLinked = pages.find((p) => Boolean(p.igAccountId));
  return igLinked?.igAccountId || void 0;
}
function bindStoreWhatsApp(storeId, wa) {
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
function unbindStoreWhatsApp(storeId) {
  const existing = waAccountsByStore.get(storeId);
  if (existing) {
    if (existing.phoneNumberId && waStoreIdByPhoneId.get(existing.phoneNumberId) === storeId) {
      waStoreIdByPhoneId.delete(existing.phoneNumberId);
    }
    waAccountsByStore.delete(storeId);
    persistRuntimeCache();
  }
}
function getStoreWhatsApp(storeId) {
  if (!storeId) return null;
  return waAccountsByStore.get(storeId) ?? null;
}
function bindStoreEsewa(storeId, cfg) {
  knownStoreIds.add(storeId);
  esewaConfigsByStore.set(storeId, {
    env: cfg.env === "live" ? "live" : "sandbox",
    productCode: cfg.productCode.trim().slice(0, 80),
    secretKey: cfg.secretKey.trim()
  });
  persistRuntimeCache();
}
function unbindStoreEsewa(storeId) {
  if (esewaConfigsByStore.delete(storeId)) {
    persistRuntimeCache();
  }
}
function getStoreEsewa(storeId) {
  if (!storeId) return null;
  return esewaConfigsByStore.get(storeId) ?? null;
}
function bindStoreKhalti(storeId, cfg) {
  knownStoreIds.add(storeId);
  khaltiConfigsByStore.set(storeId, {
    env: cfg.env === "live" ? "live" : "sandbox",
    publicKey: (cfg.publicKey || "").trim().slice(0, 120),
    merchantId: (cfg.merchantId || "").trim().slice(0, 80),
    secretKey: cfg.secretKey.trim()
  });
  persistRuntimeCache();
}
function unbindStoreKhalti(storeId) {
  if (khaltiConfigsByStore.delete(storeId)) {
    persistRuntimeCache();
  }
}
function getStoreKhalti(storeId) {
  if (!storeId) return null;
  return khaltiConfigsByStore.get(storeId) ?? null;
}
function resolveStoreIdByWaPhoneId(phoneNumberId) {
  if (phoneNumberId) {
    const exact = waStoreIdByPhoneId.get(phoneNumberId);
    if (exact) return exact;
  }
  return void 0;
}
function resolveWhatsAppCredentials(storeId) {
  const bound = getStoreWhatsApp(storeId);
  if (bound?.phoneNumberId && bound?.accessToken) {
    return {
      phoneNumberId: bound.phoneNumberId,
      accessToken: bound.accessToken,
      displayPhone: bound.displayPhone,
      verifiedName: bound.verifiedName,
      wabaId: bound.wabaId,
      usingEnvFallback: false
    };
  }
  return null;
}
function normalizeTriggerConfig(cfg) {
  const replyMode = cfg.replyMode === "public_comment" || cfg.replyMode === "both" ? cfg.replyMode : "private_dm";
  return {
    enabled: cfg.enabled !== false,
    replyMode,
    storeId: typeof cfg.storeId === "string" ? cfg.storeId.trim().slice(0, 128) : "",
    appOrigin: typeof cfg.appOrigin === "string" ? cfg.appOrigin.trim().slice(0, 300) : "",
    storeName: typeof cfg.storeName === "string" && cfg.storeName.trim() ? cfg.storeName.trim().slice(0, 80) : DEFAULT_TRIGGER_CONFIG.storeName,
    currency: typeof cfg.currency === "string" && cfg.currency.trim() ? cfg.currency.trim().slice(0, 10) : DEFAULT_TRIGGER_CONFIG.currency,
    shippingFee: typeof cfg.shippingFee === "number" && Number.isFinite(cfg.shippingFee) ? Math.max(0, Math.min(1e4, cfg.shippingFee)) : DEFAULT_TRIGGER_CONFIG.shippingFee,
    shippingPolicy: typeof cfg.shippingPolicy === "string" ? cfg.shippingPolicy.trim().slice(0, 600) : DEFAULT_TRIGGER_CONFIG.shippingPolicy,
    shopLocation: typeof cfg.shopLocation === "string" ? cfg.shopLocation.trim().slice(0, 300) : DEFAULT_TRIGGER_CONFIG.shopLocation,
    shopMapUrl: typeof cfg.shopMapUrl === "string" ? cfg.shopMapUrl.trim().slice(0, 400) : DEFAULT_TRIGGER_CONFIG.shopMapUrl || "",
    keywords: normalizeKeywordList(cfg.keywords, DEFAULT_TRIGGER_CONFIG.keywords, true),
    template: typeof cfg.template === "string" && cfg.template.trim() ? cfg.template.trim().slice(0, 500) : DEFAULT_TRIGGER_CONFIG.template,
    priceKeywords: normalizeKeywordList(cfg.priceKeywords, DEFAULT_TRIGGER_CONFIG.priceKeywords, true),
    priceTemplate: typeof cfg.priceTemplate === "string" && cfg.priceTemplate.trim() ? cfg.priceTemplate.trim().slice(0, 500) : DEFAULT_TRIGGER_CONFIG.priceTemplate,
    deliveryKeywords: normalizeKeywordList(
      cfg.deliveryKeywords,
      DEFAULT_TRIGGER_CONFIG.deliveryKeywords,
      true
    ),
    deliveryTemplate: typeof cfg.deliveryTemplate === "string" && cfg.deliveryTemplate.trim() ? cfg.deliveryTemplate.trim().slice(0, 500) : DEFAULT_TRIGGER_CONFIG.deliveryTemplate,
    locationKeywords: normalizeKeywordList(
      cfg.locationKeywords,
      DEFAULT_TRIGGER_CONFIG.locationKeywords,
      true
    ),
    locationTemplate: typeof cfg.locationTemplate === "string" && cfg.locationTemplate.trim() ? cfg.locationTemplate.trim().slice(0, 500) : DEFAULT_TRIGGER_CONFIG.locationTemplate
  };
}
function normalizeCatalogProducts(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, 150)) {
    if (!item || typeof item !== "object") continue;
    const obj = item;
    const name = typeof obj.name === "string" ? obj.name.trim().slice(0, 120) : "";
    if (!name) continue;
    const sku = typeof obj.sku === "string" ? obj.sku.trim().slice(0, 40) : "";
    const id = typeof obj.id === "string" ? obj.id.trim().slice(0, 128) : void 0;
    const price = typeof obj.price === "number" && Number.isFinite(obj.price) ? Math.max(0, Math.min(1e6, obj.price)) : 0;
    const stock = typeof obj.stock === "number" && Number.isFinite(obj.stock) ? Math.max(0, Math.min(1e6, Math.round(obj.stock))) : 0;
    const variants = Array.isArray(obj.variants) ? obj.variants.filter((v) => typeof v === "string").map((v) => v.trim().slice(0, 60)).filter(Boolean).slice(0, 15) : [];
    const linkedPostIds = Array.isArray(obj.linkedPostIds) ? obj.linkedPostIds.filter((p) => typeof p === "string").map((p) => normalizeSocialPostId(p)).filter(Boolean).slice(0, 20) : [];
    out.push({
      ...id ? { id } : {},
      name,
      ...sku ? { sku } : {},
      price,
      stock,
      variants,
      linkedPostIds,
      active: obj.active !== false
    });
  }
  return out;
}
function setStoreTriggerConfig(storeId, cfg) {
  if (!storeId) return;
  knownStoreIds.add(storeId);
  triggerConfigsByStore.set(storeId, normalizeTriggerConfig(cfg));
  persistRuntimeCache();
}
function getStoreTriggerConfig(storeId) {
  if (storeId) {
    const saved = triggerConfigsByStore.get(storeId);
    if (saved) return saved;
  }
  return DEFAULT_TRIGGER_CONFIG;
}
function setStoreCatalogProducts(storeId, products) {
  if (!storeId) return;
  knownStoreIds.add(storeId);
  storeProductsByStore.set(storeId, normalizeCatalogProducts(products));
  persistRuntimeCache();
}
function getStoreCatalogProducts(storeId) {
  if (!storeId) return [];
  return storeProductsByStore.get(storeId) ?? [];
}
function rememberSenderCommentId(storeId, channel, senderId, commentId) {
  if (!senderId || !commentId) return;
  const now = Date.now();
  if (pendingCommentBySender.size > 500) {
    for (const [k, v] of pendingCommentBySender.entries()) {
      if (v.expiresAt <= now) pendingCommentBySender.delete(k);
    }
  }
  const scope = storeId?.trim() || "unscoped";
  pendingCommentBySender.set(`${scope}:${channel}:${senderId}`, {
    commentId,
    expiresAt: now + 7 * 24 * 60 * 60 * 1e3
  });
}
function peekSenderCommentId(storeId, channel, senderId) {
  const scope = storeId?.trim() || "unscoped";
  const key = `${scope}:${channel}:${senderId}`;
  const entry = pendingCommentBySender.get(key);
  if (!entry) return void 0;
  if (entry.expiresAt <= Date.now()) {
    pendingCommentBySender.delete(key);
    return void 0;
  }
  return entry.commentId;
}
function clearSenderCommentId(storeId, channel, senderId) {
  const scope = storeId?.trim() || "unscoped";
  pendingCommentBySender.delete(`${scope}:${channel}:${senderId}`);
}
function renderOAuthExchangeHtml(code, state, flow = "meta") {
  const payload = {
    type: flow === "whatsapp" ? "WA_OAUTH_AUTH_EXCHANGE" : "OAUTH_AUTH_EXCHANGE",
    code,
    state
  };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const titleText = flow === "whatsapp" ? "WhatsApp Business Connection" : "Meta Page Connection";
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
function renderOAuthCallbackHtml(success, errorMessage, flow = "meta") {
  const payload = flow === "whatsapp" ? success ? { type: "WA_OAUTH_AUTH_SUCCESS" } : { type: "WA_OAUTH_AUTH_ERROR", error: errorMessage || "WhatsApp connection failed" } : success ? { type: "OAUTH_AUTH_SUCCESS" } : { type: "OAUTH_AUTH_ERROR", error: errorMessage || "Authentication failed" };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const titleText = flow === "whatsapp" ? "WhatsApp Business Connection" : "Meta Page Connection";
  const statusText = success ? flow === "whatsapp" ? "WhatsApp Business connected. You can close this window and return to the app." : "Meta Page connected. You can close this window and return to the app." : flow === "whatsapp" ? `WhatsApp connection did not complete${errorMessage ? ": " + errorMessage : ""}. You can close this window and try again.` : `Meta connection did not complete${errorMessage ? ": " + errorMessage : ""}. You can close this window and try again.`;
  const safeStatusText = statusText.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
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

// server/dataDeletionLedger.ts
import fs3 from "fs";
import path3 from "path";
var LEDGER_PATH = path3.resolve(process.cwd(), ".meta-data-deletions.json");
var MAX_RECORDS = 500;
var CODE_PATTERN = /^del_[a-f0-9]{12,32}$/i;
var records = /* @__PURE__ */ new Map();
var loaded = false;
function loadOnce() {
  if (loaded) return;
  loaded = true;
  try {
    if (!fs3.existsSync(LEDGER_PATH)) return;
    const raw = fs3.readFileSync(LEDGER_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (item && typeof item === "object" && typeof item.confirmationCode === "string" && CODE_PATTERN.test(item.confirmationCode)) {
        const rec = item;
        records.set(rec.confirmationCode, {
          confirmationCode: rec.confirmationCode,
          status: "completed",
          requestedAt: typeof rec.requestedAt === "string" ? rec.requestedAt : (/* @__PURE__ */ new Date()).toISOString(),
          scopeSummary: typeof rec.scopeSummary === "string" ? rec.scopeSummary : "Meta channel bindings, webhook queues & OAuth sessions purged.",
          channelDisconnected: Boolean(rec.channelDisconnected)
        });
      }
    }
  } catch {
  }
}
function persistAtomic() {
  try {
    const entries = Array.from(records.values()).sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)).slice(0, MAX_RECORDS);
    const tmpPath = `${LEDGER_PATH}.tmp.${process.pid}`;
    fs3.writeFileSync(tmpPath, JSON.stringify(entries, null, 2), {
      encoding: "utf8",
      mode: 384
    });
    fs3.renameSync(tmpPath, LEDGER_PATH);
  } catch {
  }
}
function isValidDeletionCode(code) {
  return CODE_PATTERN.test(code.trim());
}
function recordDataDeletion(entry) {
  loadOnce();
  const normalized = {
    confirmationCode: entry.confirmationCode.trim(),
    status: "completed",
    requestedAt: entry.requestedAt,
    scopeSummary: entry.scopeSummary,
    channelDisconnected: Boolean(entry.channelDisconnected)
  };
  records.set(normalized.confirmationCode, normalized);
  while (records.size > MAX_RECORDS) {
    const oldest = Array.from(records.values()).sort(
      (a, b) => a.requestedAt.localeCompare(b.requestedAt)
    )[0];
    if (!oldest) break;
    records.delete(oldest.confirmationCode);
  }
  persistAtomic();
  return normalized;
}
function getDataDeletionRecord(code) {
  loadOnce();
  const cleaned = code.trim();
  if (!CODE_PATTERN.test(cleaned)) return null;
  return records.get(cleaned) ?? null;
}

// server/routes/mediaRoutes.ts
import QRCode from "qrcode";
function registerMediaAndQrRoutes(app, deps) {
  const { verifyStoreAccess: verifyStoreAccess2, getAppUrl: getAppUrl2 } = deps;
  const qrRateBuckets = /* @__PURE__ */ new Map();
  app.get("/api/pay/qr.png", async (req, res) => {
    const ip = (req.ip || req.socket.remoteAddress || "unknown").slice(0, 64);
    const now = Date.now();
    const bucket = qrRateBuckets.get(ip);
    if (!bucket || now > bucket.resetAt) {
      if (qrRateBuckets.size > 2e3) qrRateBuckets.clear();
      qrRateBuckets.set(ip, { count: 1, resetAt: now + 6e4 });
    } else if (bucket.count >= 60) {
      res.status(429).send("Too many QR requests. Please retry shortly.");
      return;
    } else {
      bucket.count += 1;
    }
    const rawData = req.query.data;
    if (typeof rawData !== "string" || !rawData.trim() || rawData.length > 600) {
      res.status(400).send("Invalid QR payload");
      return;
    }
    try {
      const pngBuffer = await QRCode.toBuffer(rawData.trim(), {
        type: "png",
        width: 420,
        margin: 2,
        errorCorrectionLevel: "M"
      }).catch(
        () => QRCode.toBuffer(rawData.trim(), {
          type: "png",
          width: 420,
          margin: 2,
          errorCorrectionLevel: "L"
        })
      );
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(pngBuffer);
    } catch {
      res.status(500).send("Failed to generate QR image");
    }
  });
  app.post("/api/media/upload", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const rawDataUrl = typeof body?.imageDataUrl === "string" ? body.imageDataUrl.trim() : "";
    const appBase = getAppUrl2();
    const reqHost = (req.get("x-forwarded-host") || req.get("host") || "").split(",")[0].trim();
    const baseOrigin = appBase && appBase.startsWith("https://") && !appBase.includes("localhost") ? appBase : reqHost ? `https://${reqHost}` : appBase;
    const result = await handleProductImageUpload({
      storeId: access.storeId,
      imageDataUrl: rawDataUrl,
      baseOrigin
    });
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      filename: result.filename,
      url: result.url,
      provider: result.provider
    });
  });
  app.get("/api/media/:filename", (req, res) => {
    const rawName = typeof req.params.filename === "string" ? req.params.filename.trim() : "";
    const file = getLocalMediaFilePath(rawName);
    if (!file) {
      res.status(404).send("Not found");
      return;
    }
    res.setHeader("Content-Type", file.mime);
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.sendFile(file.path);
  });
}

// server/courierAdapters.ts
import crypto4 from "crypto";

// server/pathaoCourier.ts
import crypto3 from "crypto";
var PATHAO_SANDBOX_BASE = "https://courier-api-sandbox.pathao.com";
var PATHAO_LIVE_BASE = "https://api-hermes.pathao.com";
var PATHAO_SANDBOX_TIMEOUT_MS = 35e3;
var PATHAO_LIVE_TIMEOUT_MS = 15e3;
function getPathaoTimeoutMs(envOrUrl) {
  if (envOrUrl === "live") return PATHAO_LIVE_TIMEOUT_MS;
  if (envOrUrl === "sandbox") return PATHAO_SANDBOX_TIMEOUT_MS;
  return envOrUrl.startsWith(PATHAO_SANDBOX_BASE) ? PATHAO_SANDBOX_TIMEOUT_MS : PATHAO_LIVE_TIMEOUT_MS;
}
function isTimeoutError(err) {
  if (!(err instanceof Error)) return false;
  return err.name === "TimeoutError" || err.name === "AbortError" || /aborted due to timeout|timed? ?out/i.test(err.message);
}
function formatPathaoError(err, env, fallback) {
  if (isTimeoutError(err)) {
    return env === "sandbox" ? "Pathao Sandbox API took too long to respond. Please try again in a moment, or switch to local demo mode." : "Pathao Live API timed out. Please try again in a moment.";
  }
  return err instanceof Error && err.message ? err.message : fallback;
}
var PATHAO_SIMULATION_STAGES = [
  "Pickup Pending",
  "Rider Assigned",
  "Picked Up by Rider",
  "In Transit - Central Sorting Hub",
  "Out for Delivery",
  "Delivered"
];
var globalStore2 = globalThis;
var pathaoConfigsByStore = globalStore2.__pathaoConfigsByStore ??= /* @__PURE__ */ new Map();
var pathaoSimulatedOrders = globalStore2.__pathaoSimulatedOrders ??= /* @__PURE__ */ new Map();
function getSealingKey() {
  return getServerSealingKey();
}
function normalizePathaoToken(raw) {
  if (!raw) return "";
  let cleaned = raw.trim();
  if (cleaned.startsWith('"') && cleaned.endsWith('"') || cleaned.startsWith("'") && cleaned.endsWith("'")) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  cleaned = cleaned.replace(/^bearer\s+/i, "").trim();
  return cleaned.slice(0, 4e3);
}
function hasPathaoDirectToken(cfg) {
  return Boolean(normalizePathaoToken(cfg?.accessToken) || normalizePathaoToken(cfg?.refreshToken));
}
function hasPathaoOAuthCreds(cfg) {
  return Boolean(
    cfg?.clientId && cfg.clientId !== "sandbox-merchant-client" && cfg?.clientSecret && cfg.clientSecret !== "sandbox-client-secret" && cfg?.password
  );
}
function hasPathaoRefreshCreds(cfg) {
  return Boolean(
    normalizePathaoToken(cfg?.refreshToken) && !normalizePathaoToken(cfg?.refreshToken).startsWith("sandbox-") && cfg?.clientId && cfg.clientId !== "sandbox-merchant-client" && cfg?.clientSecret && cfg.clientSecret !== "sandbox-client-secret"
  );
}
function shouldUseRealPathaoApi(cfg) {
  if (!cfg) return false;
  if (cfg.env === "live") return true;
  const at = normalizePathaoToken(cfg.accessToken);
  const rt = normalizePathaoToken(cfg.refreshToken);
  if (at && !at.startsWith("sandbox-")) return true;
  if (rt && !rt.startsWith("sandbox-")) return true;
  return hasPathaoOAuthCreds(cfg);
}
function sealConnectedPathao(cfg) {
  const hasOAuth = Boolean(cfg?.clientId && cfg?.clientSecret);
  const hasToken = hasPathaoDirectToken(cfg);
  if (!hasOAuth && !hasToken) return "";
  const key = getSealingKey();
  if (!key) return "";
  const authMode = cfg.authMode === "token" || !hasOAuth && hasToken ? "token" : "oauth";
  const payload = JSON.stringify({
    env: cfg.env === "live" ? "live" : "sandbox",
    authMode,
    clientId: (cfg.clientId || "").trim().slice(0, 80),
    clientSecret: (cfg.clientSecret || "").trim(),
    username: (cfg.username || "").trim().slice(0, 160),
    password: (cfg.password || "").trim(),
    accessToken: normalizePathaoToken(cfg.accessToken),
    refreshToken: normalizePathaoToken(cfg.refreshToken),
    pathaoStoreId: (cfg.pathaoStoreId || "").trim().slice(0, 80)
  });
  const iv = crypto3.randomBytes(12);
  const cipher = crypto3.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `pth:v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}
function unsealConnectedPathao(sealed) {
  if (!sealed || typeof sealed !== "string" || !sealed.startsWith("pth:v1:")) {
    return null;
  }
  const key = getSealingKey();
  if (!key) return null;
  const parts = sealed.split(":");
  if (parts.length !== 5) return null;
  try {
    const iv = Buffer.from(parts[2], "hex");
    const tag = Buffer.from(parts[3], "hex");
    const ciphertext = Buffer.from(parts[4], "hex");
    const decipher = crypto3.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plaintext);
    const accessToken = String(parsed?.accessToken || "").trim().slice(0, 4e3);
    const refreshToken = String(parsed?.refreshToken || "").trim().slice(0, 4e3);
    const clientId = String(parsed?.clientId || "").trim().slice(0, 80);
    const clientSecret = String(parsed?.clientSecret || "").trim();
    const hasOAuth = Boolean(clientId && clientSecret);
    const hasToken = Boolean(accessToken || refreshToken);
    if (!hasOAuth && !hasToken) return null;
    const authMode = parsed.authMode === "token" || !hasOAuth && hasToken ? "token" : "oauth";
    return {
      env: parsed.env === "live" ? "live" : "sandbox",
      authMode,
      clientId,
      clientSecret,
      username: String(parsed.username || "").trim().slice(0, 160),
      password: String(parsed.password || "").trim(),
      accessToken: accessToken || void 0,
      refreshToken: refreshToken || void 0,
      pathaoStoreId: String(parsed.pathaoStoreId || "").trim().slice(0, 80),
      cachedToken: accessToken || void 0
    };
  } catch {
    return null;
  }
}
function bindStorePathao(storeId, cfg) {
  const accessToken = normalizePathaoToken(cfg.accessToken);
  const refreshToken = normalizePathaoToken(cfg.refreshToken);
  const cachedToken = normalizePathaoToken(cfg.cachedToken) || accessToken;
  const clientId = (cfg.clientId || "").trim().slice(0, 80);
  const clientSecret = (cfg.clientSecret || "").trim();
  const hasOAuth = Boolean(clientId && clientSecret);
  const authMode = cfg.authMode === "token" || !hasOAuth && (accessToken || refreshToken) ? "token" : "oauth";
  pathaoConfigsByStore.set(storeId, {
    env: cfg.env === "live" ? "live" : "sandbox",
    authMode,
    clientId,
    clientSecret,
    username: (cfg.username || "").trim().slice(0, 160),
    password: (cfg.password || "").trim(),
    accessToken: accessToken || void 0,
    refreshToken: refreshToken || void 0,
    pathaoStoreId: (cfg.pathaoStoreId || "").trim().slice(0, 80),
    cachedToken: cachedToken || void 0,
    tokenExpiresAt: cfg.tokenExpiresAt
  });
}
function unbindStorePathao(storeId) {
  pathaoConfigsByStore.delete(storeId);
}
function getStorePathao(storeId) {
  if (!storeId) return null;
  return pathaoConfigsByStore.get(storeId) ?? null;
}
async function getPathaoAccessToken(storeId, options) {
  const config = getStorePathao(storeId);
  if (!config) {
    return { token: null, error: "Pathao credentials are not configured." };
  }
  const forceRefresh = Boolean(options?.forceRefresh);
  const isExpired = Boolean(config.tokenExpiresAt && config.tokenExpiresAt <= Date.now() + 6e4);
  if (!forceRefresh && !isExpired) {
    if (config.cachedToken) return { token: config.cachedToken };
    if (config.accessToken) return { token: config.accessToken };
  }
  const baseUrl = config.env === "live" ? PATHAO_LIVE_BASE : PATHAO_SANDBOX_BASE;
  if (hasPathaoRefreshCreds(config)) {
    try {
      const res = await fetch(`${baseUrl}/aladdin/api/v1/issue-token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        signal: AbortSignal.timeout(getPathaoTimeoutMs(config.env)),
        body: JSON.stringify({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          refresh_token: config.refreshToken,
          grant_type: "refresh_token"
        })
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.access_token) {
          config.cachedToken = data.access_token;
          config.accessToken = data.access_token;
          if (data.refresh_token) config.refreshToken = data.refresh_token;
          config.tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1e3;
          return { token: data.access_token, refreshed: true };
        }
      } else if (!config.username || !config.password) {
        const errBody = await res.json().catch(() => ({}));
        return {
          token: null,
          error: errBody?.message || `Pathao refresh token failed (${res.status}). Paste a fresh API Key and Refresh Token.`
        };
      }
    } catch (err) {
      if (!config.username || !config.password) {
        return {
          token: null,
          error: formatPathaoError(err, config.env, "Unable to reach Pathao token refresh API.")
        };
      }
    }
  }
  if (config.clientId && config.clientId !== "sandbox-merchant-client" && config.clientSecret && config.clientSecret !== "sandbox-client-secret" && config.username && config.password) {
    try {
      const res = await fetch(`${baseUrl}/aladdin/api/v1/issue-token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        signal: AbortSignal.timeout(getPathaoTimeoutMs(config.env)),
        body: JSON.stringify({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          username: config.username,
          password: config.password,
          grant_type: "password"
        })
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        return {
          token: null,
          error: errBody?.message || `Pathao token request failed (${res.status}).`
        };
      }
      const data = await res.json();
      if (data.access_token) {
        config.cachedToken = data.access_token;
        config.accessToken = data.access_token;
        if (data.refresh_token) config.refreshToken = data.refresh_token;
        config.tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1e3;
        return { token: data.access_token, refreshed: true };
      }
      return { token: null, error: "Pathao did not return an access token." };
    } catch (err) {
      return {
        token: null,
        error: formatPathaoError(err, config.env, "Unable to reach Pathao API.")
      };
    }
  }
  if (forceRefresh) {
    return {
      token: null,
      error: "Your Pathao API Key was rejected or expired. Paste a fresh API Key, or add Client ID & Secret for automatic refresh."
    };
  }
  if (config.accessToken) {
    return { token: config.accessToken };
  }
  return {
    token: null,
    error: "Pathao API Key (or Client ID, Client Secret & Refresh Token) is required."
  };
}
async function pathaoAuthorizedFetch(storeId, url, init = {}) {
  const firstToken = await getPathaoAccessToken(storeId);
  if (!firstToken.token) {
    return { res: null, error: firstToken.error || "Could not authenticate with Pathao API." };
  }
  const doRequest = (token) => fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(getPathaoTimeoutMs(url)),
    headers: {
      Accept: "application/json",
      ...init.headers,
      Authorization: `Bearer ${token}`
    }
  });
  let res = await doRequest(firstToken.token);
  if (res.status === 401) {
    const refreshed = await getPathaoAccessToken(storeId, { forceRefresh: true });
    if (refreshed.token) {
      res = await doRequest(refreshed.token);
    } else if (refreshed.error) {
      return { res, error: refreshed.error };
    }
  }
  return { res };
}
async function bookConsignmentWithPathao(params) {
  const {
    storeId,
    orderNumber,
    recipientName,
    recipientPhone,
    recipientAddress,
    deliveryZone,
    amountToCollect,
    itemDescription,
    itemQuantity,
    specialInstruction
  } = params;
  const config = getStorePathao(storeId);
  const isLive = config?.env === "live";
  if (isLive && config) {
    try {
      const { res, error: authErr } = await pathaoAuthorizedFetch(
        storeId,
        `${PATHAO_LIVE_BASE}/aladdin/api/v1/orders`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            store_id: Number(config.pathaoStoreId) || 1,
            merchant_order_id: orderNumber,
            recipient_name: recipientName.trim().slice(0, 100),
            recipient_phone: recipientPhone.trim().slice(0, 32),
            recipient_address: recipientAddress.trim().slice(0, 220),
            recipient_city: 1,
            recipient_zone: deliveryZone === "outside_valley" ? 2 : 1,
            delivery_type: 48,
            item_type: 2,
            special_instruction: (specialInstruction || "Please call customer before delivery").slice(0, 200),
            item_quantity: Math.max(1, Math.round(Number(itemQuantity) || 1)),
            item_weight: 0.5,
            amount_to_collect: Math.max(0, Math.round(amountToCollect)),
            item_description: (itemDescription || "Social Shop Order").slice(0, 200)
          })
        }
      );
      if (!res) {
        return {
          success: false,
          consignmentId: "",
          trackingNumber: "",
          deliveryFee: 0,
          orderStatus: "Error",
          trackingUrl: "",
          isSandbox: false,
          message: "",
          error: authErr || "Could not authenticate with Pathao Live API. Check credentials."
        };
      }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          success: false,
          consignmentId: "",
          trackingNumber: "",
          deliveryFee: 0,
          orderStatus: "Error",
          trackingUrl: "",
          isSandbox: false,
          message: "",
          error: body?.message || `Pathao API rejected booking (${res.status}).`
        };
      }
      const consignmentId2 = body.data?.consignment_id || "";
      if (!consignmentId2) {
        return {
          success: false,
          consignmentId: "",
          trackingNumber: "",
          deliveryFee: 0,
          orderStatus: "Error",
          trackingUrl: "",
          isSandbox: false,
          message: "",
          error: "Pathao Live API succeeded but did not return a consignment ID."
        };
      }
      return {
        success: true,
        consignmentId: consignmentId2,
        trackingNumber: consignmentId2,
        deliveryFee: Number(body.data?.delivery_fee) || (deliveryZone === "outside_valley" ? 150 : 100),
        orderStatus: "Pickup Pending",
        trackingUrl: `https://pathao.com/track?consignment=${encodeURIComponent(consignmentId2)}`,
        isSandbox: false,
        message: "Pathao consignment created successfully via Live Merchant API."
      };
    } catch (err) {
      return {
        success: false,
        consignmentId: "",
        trackingNumber: "",
        deliveryFee: 0,
        orderStatus: "Error",
        trackingUrl: "",
        isSandbox: false,
        message: "",
        error: formatPathaoError(err, "live", "Failed to connect to Pathao Live API.")
      };
    }
  }
  if (shouldUseRealPathaoApi(config) && config) {
    try {
      const { res } = await pathaoAuthorizedFetch(
        storeId,
        `${PATHAO_SANDBOX_BASE}/aladdin/api/v1/orders`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            store_id: Number(config.pathaoStoreId) || 1,
            merchant_order_id: orderNumber,
            recipient_name: recipientName.trim().slice(0, 100),
            recipient_phone: recipientPhone.trim().slice(0, 32),
            recipient_address: recipientAddress.trim().slice(0, 220),
            recipient_city: 1,
            recipient_zone: deliveryZone === "outside_valley" ? 2 : 1,
            delivery_type: 48,
            item_type: 2,
            special_instruction: (specialInstruction || "Please call customer before delivery").slice(0, 200),
            item_quantity: Math.max(1, Math.round(Number(itemQuantity) || 1)),
            item_weight: 0.5,
            amount_to_collect: Math.max(0, Math.round(amountToCollect)),
            item_description: (itemDescription || "Social Shop Order").slice(0, 200)
          })
        }
      );
      if (res?.ok) {
        const body = await res.json();
        if (body.data?.consignment_id) {
          const cid = body.data.consignment_id;
          return {
            success: true,
            consignmentId: cid,
            trackingNumber: cid,
            deliveryFee: Number(body.data.delivery_fee) || (deliveryZone === "outside_valley" ? 150 : 100),
            orderStatus: "Pickup Pending",
            trackingUrl: `https://pathao.com/track?consignment=${encodeURIComponent(cid)}`,
            isSandbox: true,
            message: "Consignment booked via Pathao Sandbox Merchant API."
          };
        }
      }
    } catch {
    }
  }
  const randomSuffix = Math.floor(1e5 + Math.random() * 9e5);
  const consignmentId = `PTH-SBX-${randomSuffix}`;
  const deliveryFee = deliveryZone === "outside_valley" ? 150 : 100;
  const now = Date.now();
  pathaoSimulatedOrders.set(consignmentId, {
    storeId,
    consignmentId,
    orderNumber,
    recipientName,
    recipientPhone,
    recipientAddress,
    amountToCollect,
    deliveryFee,
    createdAt: now,
    stageIndex: 0,
    status: PATHAO_SIMULATION_STAGES[0],
    riderName: "Bikash Tamang",
    riderPhone: "+977-9818554210",
    stageTimestamps: { 0: now }
  });
  return {
    success: true,
    consignmentId,
    trackingNumber: consignmentId,
    deliveryFee,
    orderStatus: PATHAO_SIMULATION_STAGES[0],
    trackingUrl: `https://pathao.com/track?consignment=${encodeURIComponent(consignmentId)}`,
    isSandbox: true,
    message: "Consignment booked in Pathao Sandbox Mode. Waybill generated."
  };
}
function formatEventTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
async function getPathaoConsignmentTracking(storeId, consignmentId, orderNumber = "") {
  const config = getStorePathao(storeId);
  const isSimulated = consignmentId.startsWith("PTH-SBX-") || pathaoSimulatedOrders.has(consignmentId);
  if (config?.env === "live" && !isSimulated) {
    try {
      const { res } = await pathaoAuthorizedFetch(
        storeId,
        `${PATHAO_LIVE_BASE}/aladdin/api/v1/orders/${encodeURIComponent(consignmentId)}/info`,
        { method: "GET" }
      );
      if (res?.ok) {
        const body = await res.json();
        const status = body.data?.order_status || "In Transit";
        return {
          consignmentId: body.data?.consignment_id || consignmentId,
          orderNumber: body.data?.merchant_order_id || orderNumber,
          courier: "Pathao Parcel",
          status,
          deliveryFee: Number(body.data?.delivery_fee) || 0,
          trackingUrl: `https://pathao.com/track?consignment=${encodeURIComponent(consignmentId)}`,
          isSandbox: false,
          timeline: [
            {
              status,
              time: body.data?.updated_at ? formatEventTime(Date.parse(body.data.updated_at) || Date.now()) : formatEventTime(Date.now()),
              description: `Live status fetched from Pathao Merchant API for ${consignmentId}.`
            }
          ]
        };
      }
    } catch (err) {
      return {
        consignmentId,
        orderNumber,
        courier: "Pathao Parcel",
        status: "Unavailable",
        deliveryFee: 0,
        trackingUrl: `https://pathao.com/track?consignment=${encodeURIComponent(consignmentId)}`,
        isSandbox: false,
        timeline: [],
        error: formatPathaoError(err, "live", "Unable to fetch live Pathao tracking info.")
      };
    }
  }
  let record = pathaoSimulatedOrders.get(consignmentId);
  if (record && record.storeId && record.storeId !== storeId) {
    return {
      consignmentId,
      orderNumber,
      courier: "Pathao Parcel",
      status: "Unavailable",
      deliveryFee: 0,
      trackingUrl: "",
      isSandbox: true,
      timeline: [],
      error: "You do not have permission to view this consignment."
    };
  }
  if (!record) {
    const now = Date.now();
    record = {
      storeId,
      consignmentId,
      orderNumber,
      recipientName: "Customer",
      recipientPhone: "",
      recipientAddress: "Delivery Address",
      amountToCollect: 0,
      deliveryFee: 100,
      createdAt: now,
      stageIndex: 0,
      status: PATHAO_SIMULATION_STAGES[0],
      riderName: "Bikash Tamang",
      riderPhone: "+977-9818554210",
      stageTimestamps: { 0: now }
    };
    pathaoSimulatedOrders.set(consignmentId, record);
  }
  const descriptions = [
    `Waybill ${consignmentId} generated by store merchant.`,
    `Pathao Rider ${record.riderName} (${record.riderPhone}) assigned for shop pickup.`,
    "Rider collected the parcel from seller pickup location.",
    "Parcel scanned at Pathao Kathmandu Central Sorting Hub.",
    `Rider out for delivery to ${record.recipientAddress}. COD to collect: ${record.amountToCollect > 0 ? record.amountToCollect : "0 (Prepaid)"}.`,
    "Parcel handed over to customer. Proof of delivery confirmed."
  ];
  const timeline = [];
  for (let i = 0; i <= record.stageIndex && i < PATHAO_SIMULATION_STAGES.length; i++) {
    timeline.push({
      status: PATHAO_SIMULATION_STAGES[i],
      time: formatEventTime(record.stageTimestamps[i] || record.createdAt),
      description: descriptions[i]
    });
  }
  return {
    consignmentId,
    orderNumber: record.orderNumber || orderNumber,
    courier: "Pathao Parcel",
    status: record.status,
    deliveryFee: record.deliveryFee,
    trackingUrl: `https://pathao.com/track?consignment=${encodeURIComponent(consignmentId)}`,
    isSandbox: true,
    timeline
  };
}
function progressPathaoSimulationStep(storeId, consignmentId, nextStatus) {
  let record = pathaoSimulatedOrders.get(consignmentId);
  if (record && record.storeId && record.storeId !== storeId) {
    return {
      ok: false,
      status: "Forbidden",
      stageIndex: -1,
      error: "You do not have permission to update this consignment.",
      httpStatus: 403
    };
  }
  if (!record) {
    if (!consignmentId.startsWith("PTH-SBX-")) {
      return {
        ok: false,
        status: "Not Found",
        stageIndex: -1,
        error: "Sandbox consignment not found for this store.",
        httpStatus: 404
      };
    }
    const now2 = Date.now();
    record = {
      storeId,
      consignmentId,
      orderNumber: "",
      recipientName: "Customer",
      recipientPhone: "",
      recipientAddress: "Delivery Address",
      amountToCollect: 0,
      deliveryFee: 100,
      createdAt: now2,
      stageIndex: 0,
      status: PATHAO_SIMULATION_STAGES[0],
      riderName: "Bikash Tamang",
      riderPhone: "+977-9818554210",
      stageTimestamps: { 0: now2 }
    };
    pathaoSimulatedOrders.set(consignmentId, record);
  }
  let targetIndex = record.stageIndex + 1;
  if (nextStatus) {
    const idx = PATHAO_SIMULATION_STAGES.indexOf(
      nextStatus
    );
    if (idx !== -1) targetIndex = idx;
  }
  if (targetIndex >= PATHAO_SIMULATION_STAGES.length) {
    targetIndex = PATHAO_SIMULATION_STAGES.length - 1;
  }
  const now = Date.now();
  for (let i = record.stageIndex + 1; i <= targetIndex; i++) {
    record.stageTimestamps[i] = now;
  }
  record.stageIndex = targetIndex;
  record.status = PATHAO_SIMULATION_STAGES[targetIndex];
  return { ok: true, status: record.status, stageIndex: record.stageIndex };
}
async function listPathaoPickupStores(storeId) {
  const config = getStorePathao(storeId);
  if (!config) {
    return {
      ok: false,
      isSandbox: true,
      stores: [],
      message: "",
      error: "Connect Pathao credentials first, then test connection."
    };
  }
  const useRealApi = shouldUseRealPathaoApi(config);
  if (useRealApi) {
    const baseUrl = config.env === "live" ? PATHAO_LIVE_BASE : PATHAO_SANDBOX_BASE;
    try {
      const { res, error: authErr } = await pathaoAuthorizedFetch(
        storeId,
        `${baseUrl}/aladdin/api/v1/stores`,
        { method: "GET" }
      );
      if (!res) {
        return {
          ok: false,
          isSandbox: config.env !== "live",
          stores: [],
          message: "",
          error: authErr || "Could not authenticate with Pathao API."
        };
      }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const envName = config.env === "live" ? "Live" : "Sandbox";
        const nestedErr = typeof body?.error === "string" ? body.error : body?.error?.description || "";
        const upstreamMsg = [body?.message, nestedErr].filter(Boolean).join(" \u2014 ");
        if (res.status === 401) {
          const otherEnv = config.env === "sandbox" ? "Live" : "Sandbox";
          const shortAuthErr = config.refreshToken && (!config.clientId || !config.clientSecret) ? "Add Client ID & Secret to auto-refresh, or paste a fresh Access Token." : authErr || `Use an active ${envName} Access Token (not ${otherEnv} or Client ID).`;
          return {
            ok: false,
            isSandbox: config.env !== "live",
            stores: [],
            message: "",
            error: `Pathao ${envName} rejected token (401). ${shortAuthErr}${upstreamMsg ? ` [${upstreamMsg}]` : ""}`
          };
        }
        return {
          ok: false,
          isSandbox: config.env !== "live",
          stores: [],
          message: "",
          error: upstreamMsg || `Pathao rejected store lookup (${res.status}).`
        };
      }
      const rawList = Array.isArray(body?.data?.data) ? body.data.data : [];
      const stores = rawList.filter((s) => s?.store_id !== void 0 && s?.store_id !== null).map((s) => ({
        id: String(s.store_id),
        name: String(s.store_name || `Store #${s.store_id}`).slice(0, 100),
        address: String(s.store_address || "").slice(0, 200),
        isDefault: Boolean(s.is_default_store)
      }));
      return {
        ok: true,
        isSandbox: config.env !== "live",
        stores,
        message: stores.length > 0 ? `Connection verified! Loaded ${stores.length} Pathao pickup store${stores.length === 1 ? "" : "s"}.` : "Connection verified! No pickup stores found yet in your Pathao dashboard."
      };
    } catch (err) {
      return {
        ok: false,
        isSandbox: config.env !== "live",
        stores: [],
        message: "",
        error: formatPathaoError(err, config.env, "Unable to reach Pathao API.")
      };
    }
  }
  return {
    ok: true,
    isSandbox: true,
    stores: [
      { id: "1", name: "Main Shop Pickup (Sandbox)", address: "Kathmandu Valley Hub", isDefault: true },
      { id: "2", name: "Branch Warehouse (Sandbox)", address: "Lalitpur Dispatch Point", isDefault: false }
    ],
    message: "Sandbox connection verified! Sample pickup stores loaded for testing."
  };
}

// src/utils/courierSmartPaste.ts
function isCourierProviderId(value) {
  return value === "pathao" || value === "ncm" || value === "upaya";
}
function sanitizeCourierError(message, fallback) {
  const raw = typeof message === "string" ? message.trim() : "";
  if (!raw) return fallback;
  const cleaned = raw.replace(/(bearer|token|key)\s+[a-zA-Z0-9._~+/=-]{12,}/gi, "$1 [redacted]").replace(/[a-zA-Z0-9_-]{32,}/g, (m) => m.includes("-") ? m : "[redacted]").slice(0, 220);
  return cleaned || fallback;
}

// server/courierAdapters.ts
var NCM_LIVE_BASE = "https://portal.nepalcanmove.com";
var NCM_SANDBOX_BASE = "https://demo.nepalcanmove.com";
var UPAYA_LIVE_BASE = "https://delivery.upaya.com.np";
var COURIER_FETCH_TIMEOUT_MS = 1e4;
var NCM_SIM_STAGES = [
  "Order Created",
  "Pickup Scheduled",
  "Received at Origin Branch",
  "In Transit to Destination Branch",
  "Out for Delivery",
  "Delivered"
];
var UPAYA_SIM_STAGES = [
  "Booking Created",
  "Driver Assigned",
  "Picked Up",
  "In Transit",
  "Arriving Shortly",
  "Delivered"
];
var SEAL_PREFIXES = {
  ncm: "ncm:v1:",
  upaya: "upy:v1:"
};
var globalCourierStore = globalThis;
var ncmConfigsByStore = globalCourierStore.__ncmConfigsByStore ??= /* @__PURE__ */ new Map();
var upayaConfigsByStore = globalCourierStore.__upayaConfigsByStore ??= /* @__PURE__ */ new Map();
var simOrders = globalCourierStore.__otherCourierSimOrders ??= /* @__PURE__ */ new Map();
function getTokenMap(provider) {
  return provider === "ncm" ? ncmConfigsByStore : upayaConfigsByStore;
}
function formatTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
function maskLabel(prefix, env, token) {
  if (env === "sandbox" && (!token || token.startsWith("sandbox-"))) {
    return `${prefix} Sandbox`;
  }
  const suffix = token.length >= 4 ? `\u2022\u2022\u2022\u2022${token.slice(-4)}` : "Connected";
  return `${prefix} (${suffix})`;
}
function sealCourierTokenConfig(provider, cfg) {
  if (!cfg?.apiToken) return "";
  const key = getServerSealingKey();
  if (!key) return "";
  const payload = JSON.stringify({
    env: cfg.env === "live" ? "live" : "sandbox",
    connectionMode: cfg.connectionMode === "platform_managed" ? "platform_managed" : "byo_merchant",
    apiToken: cfg.apiToken.trim().slice(0, 1e3),
    locationId: (cfg.locationId || "").trim().slice(0, 80),
    locationName: (cfg.locationName || "").trim().slice(0, 120),
    accountLabel: (cfg.accountLabel || "").trim().slice(0, 120)
  });
  const iv = crypto4.randomBytes(12);
  const cipher = crypto4.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${SEAL_PREFIXES[provider]}${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}
function unsealCourierTokenConfig(provider, sealed) {
  const prefix = SEAL_PREFIXES[provider];
  if (!sealed || typeof sealed !== "string" || !sealed.startsWith(prefix)) {
    return null;
  }
  const key = getServerSealingKey();
  if (!key) return null;
  const parts = sealed.split(":");
  if (parts.length !== 5) return null;
  try {
    const iv = Buffer.from(parts[2], "hex");
    const tag = Buffer.from(parts[3], "hex");
    const ciphertext = Buffer.from(parts[4], "hex");
    const decipher = crypto4.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plaintext);
    if (!parsed?.apiToken) return null;
    return {
      env: parsed.env === "live" ? "live" : "sandbox",
      connectionMode: parsed.connectionMode === "platform_managed" ? "platform_managed" : "byo_merchant",
      apiToken: String(parsed.apiToken).trim().slice(0, 1e3),
      locationId: String(parsed.locationId || "").trim().slice(0, 80),
      locationName: String(parsed.locationName || "").trim().slice(0, 120),
      accountLabel: String(parsed.accountLabel || "").trim().slice(0, 120)
    };
  } catch {
    return null;
  }
}
function getCourierStatus(storeId, provider) {
  if (provider === "pathao") {
    const cfg2 = getStorePathao(storeId);
    const label = cfg2?.username || (cfg2?.authMode === "token" ? cfg2.env === "live" ? "Pathao API Key" : "Pathao Sandbox" : cfg2 ? "Pathao Sandbox" : "");
    return {
      provider: "pathao",
      configured: Boolean(cfg2),
      env: cfg2?.env ?? "sandbox",
      connectionMode: "byo_merchant",
      accountLabel: label,
      locationId: cfg2?.pathaoStoreId ?? "",
      locationName: cfg2?.pathaoStoreId ? `Store #${cfg2.pathaoStoreId}` : "",
      clientId: cfg2?.clientId ?? "",
      username: cfg2?.username ?? "",
      authMode: cfg2?.authMode ?? "oauth",
      hasRefreshToken: Boolean(cfg2?.refreshToken)
    };
  }
  const cfg = getTokenMap(provider).get(storeId);
  return {
    provider,
    configured: Boolean(cfg),
    env: cfg?.env ?? "sandbox",
    connectionMode: cfg?.connectionMode ?? "byo_merchant",
    accountLabel: cfg?.accountLabel ?? "",
    locationId: cfg?.locationId ?? "",
    locationName: cfg?.locationName ?? ""
  };
}
function parseNcmBranchList(raw) {
  const candidates = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray(raw.data) ? raw.data : raw && typeof raw === "object" && Array.isArray(raw.branches) ? raw.branches : [];
  const out = [];
  for (let i = 0; i < candidates.length && out.length < 150; i++) {
    const entry = candidates[i];
    if (typeof entry === "string" && entry.trim()) {
      const name = entry.trim().slice(0, 80);
      out.push({ id: name, name, address: "NCM Branch", isDefault: i === 0 });
      continue;
    }
    if (Array.isArray(entry) && typeof entry[0] === "string") {
      const name = entry[0].trim().slice(0, 80);
      const area = typeof entry[1] === "string" ? entry[1].trim().slice(0, 120) : "NCM Branch";
      if (name) out.push({ id: name, name, address: area, isDefault: i === 0 });
      continue;
    }
    if (entry && typeof entry === "object") {
      const rec = entry;
      const rawName = rec.name || rec.branch_name || rec.branch || rec.title || rec.code;
      const rawId = rec.code || rec.id || rawName;
      const name = typeof rawName === "string" ? rawName.trim().slice(0, 80) : "";
      const id = rawId !== void 0 && rawId !== null ? String(rawId).trim().slice(0, 80) : name;
      const address = typeof rec.address === "string" ? rec.address.trim().slice(0, 160) : typeof rec.municipality === "string" ? rec.municipality.trim().slice(0, 160) : "NCM Branch";
      if (name && id) {
        out.push({ id, name, address, isDefault: Boolean(rec.is_default || i === 0) });
      }
    }
  }
  return out;
}
async function fetchNcmLocations(env, apiToken) {
  if (env === "sandbox" && (!apiToken || apiToken.startsWith("sandbox-"))) {
    return {
      ok: true,
      locations: [
        { id: "TINKUNE", name: "Tinkune (Kathmandu Hub)", address: "Kathmandu Valley", isDefault: true },
        { id: "POKHARA", name: "Pokhara Branch", address: "Lakeside Road, Pokhara", isDefault: false },
        { id: "BIRATNAGAR", name: "Biratnagar Branch", address: "Main Road, Biratnagar", isDefault: false }
      ]
    };
  }
  const baseUrl = env === "live" ? NCM_LIVE_BASE : NCM_SANDBOX_BASE;
  const headers = {
    Accept: "application/json",
    Authorization: `Token ${apiToken}`
  };
  try {
    let res = await fetch(`${baseUrl}/api/v2/vendor/assigned-branches`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(COURIER_FETCH_TIMEOUT_MS)
    });
    if (res.status === 404 || res.status === 405) {
      res = await fetch(`${baseUrl}/api/v2/branches`, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(COURIER_FETCH_TIMEOUT_MS)
      });
    }
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        locations: [],
        error: "NCM rejected this API token. Copy a fresh token from your NCM Merchant Portal."
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        locations: [],
        error: sanitizeCourierError(
          body?.detail || body?.message || body?.error || "",
          `Could not verify your NCM token (status ${res.status}).`
        )
      };
    }
    const parsed = parseNcmBranchList(body);
    return {
      ok: true,
      locations: parsed.length > 0 ? parsed : [{ id: "TINKUNE", name: "Tinkune (Default)", address: "NCM Assigned Branch", isDefault: true }]
    };
  } catch (err) {
    return {
      ok: false,
      locations: [],
      error: sanitizeCourierError(
        err instanceof Error ? err.message : "",
        "Could not reach Nepal Can Move right now. Please try again."
      )
    };
  }
}
async function verifyUpayaKey(env, apiToken) {
  if (env === "sandbox" && (!apiToken || apiToken.startsWith("sandbox-"))) {
    return {
      ok: true,
      locations: [
        { id: "KTM-HUB", name: "Kathmandu Metro Hub (Sandbox)", address: "Ring Road Pickup Zone", isDefault: true }
      ],
      message: "Upaya test mode activated."
    };
  }
  try {
    const res = await fetch(`${UPAYA_LIVE_BASE}/api/v1/profile`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${apiToken}`,
        "X-API-Key": apiToken
      },
      signal: AbortSignal.timeout(COURIER_FETCH_TIMEOUT_MS)
    });
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        locations: [],
        message: "",
        error: "Upaya rejected this API key. Copy it again from your Upaya merchant profile."
      };
    }
    if (res.ok) {
      const body = await res.json().catch(() => ({}));
      const label = body?.data?.business_name || body?.data?.company_name || body?.data?.name || body?.business_name || body?.name || "Upaya Merchant Hub";
      return {
        ok: true,
        locations: [{ id: "UPAYA-MAIN", name: String(label).slice(0, 80), address: "Verified Merchant Account", isDefault: true }],
        message: `Connected to Upaya as ${String(label).slice(0, 80)}.`
      };
    }
    if (res.status === 404 || res.status === 405) {
      return {
        ok: true,
        locations: [{ id: "UPAYA-MAIN", name: "Upaya Default Pickup", address: "Key saved \xB7 verified on first booking", isDefault: true }],
        message: "Upaya API key saved securely. Live access will be confirmed on your first booking."
      };
    }
    return {
      ok: false,
      locations: [],
      message: "",
      error: `Upaya returned status ${res.status}. Please check your API key and try again.`
    };
  } catch (err) {
    return {
      ok: false,
      locations: [],
      message: "",
      error: sanitizeCourierError(
        err instanceof Error ? err.message : "",
        "Could not reach Upaya right now. Please try again."
      )
    };
  }
}
async function connectCourierAccount(storeId, provider, input) {
  const env = input.env === "live" ? "live" : "sandbox";
  const connectionMode = input.connectionMode === "platform_managed" ? "platform_managed" : "byo_merchant";
  if (provider === "pathao") {
    const existing2 = getStorePathao(storeId);
    const cleanTokenInput = (val) => {
      let s = (val || "").trim();
      if (s.startsWith('"') && s.endsWith('"') || s.startsWith("'") && s.endsWith("'")) {
        s = s.slice(1, -1).trim();
      }
      return s.replace(/^bearer\s+/i, "").trim().slice(0, 4e3);
    };
    const existingClientId = existing2?.clientId && existing2.clientId !== "sandbox-merchant-client" ? existing2.clientId : "";
    const existingClientSecret = existing2?.clientSecret && existing2.clientSecret !== "sandbox-client-secret" ? existing2.clientSecret : "";
    const existingAccess = existing2?.accessToken && !existing2.accessToken.startsWith("sandbox-") ? existing2.accessToken : "";
    const existingRefresh = existing2?.refreshToken && !existing2.refreshToken.startsWith("sandbox-") ? existing2.refreshToken : "";
    const rawAccess = cleanTokenInput(input.accessToken || input.apiKey || input.apiToken);
    const rawRefresh = cleanTokenInput(input.refreshToken);
    const clientId = (input.clientId || "").trim().slice(0, 80) || (input.authMode === "token" ? existingClientId : "");
    const clientSecret = (input.clientSecret || "").trim() || existingClientSecret;
    const username = (input.username || "").trim().slice(0, 160);
    const password = (input.password || "").trim() || existing2?.password || "";
    const requestedStoreId = (input.pathaoStoreId || input.locationId || "").trim().slice(0, 80);
    const wantsTokenMode = input.authMode === "token" || Boolean(rawAccess || rawRefresh) || existing2?.authMode === "token" && !username && !password;
    const accessToken = rawAccess || (wantsTokenMode ? existingAccess : "");
    const refreshToken = rawRefresh || (wantsTokenMode ? existingRefresh : "");
    if (env === "live") {
      if (wantsTokenMode) {
        const canRefresh = Boolean(refreshToken && clientId && clientSecret);
        if (!accessToken && !canRefresh) {
          return {
            ok: false,
            provider,
            env,
            connectionMode,
            accountLabel: "",
            locationId: "",
            locationName: "",
            locations: [],
            sealedToken: "",
            message: "",
            error: "Paste your Pathao API Key (or Refresh Token together with Client ID & Secret)."
          };
        }
      } else if (!clientId || !clientSecret || !username || !password) {
        return {
          ok: false,
          provider,
          env,
          connectionMode,
          accountLabel: "",
          locationId: "",
          locationName: "",
          locations: [],
          sealedToken: "",
          message: "",
          error: "Please fill in Client ID, Client Secret, Account Email, and Password."
        };
      }
    }
    const cfg = wantsTokenMode ? {
      env,
      authMode: "token",
      clientId,
      clientSecret,
      username,
      password,
      accessToken: accessToken || (env === "sandbox" ? "sandbox-pathao-token" : void 0),
      refreshToken: refreshToken || void 0,
      pathaoStoreId: requestedStoreId || "1",
      cachedToken: accessToken || void 0
    } : {
      env,
      authMode: "oauth",
      clientId: clientId || "sandbox-merchant-client",
      clientSecret: clientSecret || "sandbox-client-secret",
      username: username || "merchant@socialdesk.store",
      password,
      pathaoStoreId: requestedStoreId || "1"
    };
    bindStorePathao(storeId, cfg);
    const hasRealCreds = wantsTokenMode ? Boolean(
      accessToken && !accessToken.startsWith("sandbox-") || refreshToken && !refreshToken.startsWith("sandbox-")
    ) : Boolean(clientId && clientId !== "sandbox-merchant-client" && password);
    let locations2 = [];
    if (env === "live" || hasRealCreds) {
      const storesRes = await listPathaoPickupStores(storeId);
      if (!storesRes.ok) {
        if (existing2) bindStorePathao(storeId, existing2);
        else unbindStorePathao(storeId);
        return {
          ok: false,
          provider,
          env,
          connectionMode,
          accountLabel: "",
          locationId: "",
          locationName: "",
          locations: [],
          sealedToken: "",
          message: "",
          error: sanitizeCourierError(
            storesRes.error || "",
            wantsTokenMode ? `Pathao ${env === "live" ? "Live" : "Sandbox"} rejected this API Key / Refresh Token. Check your credentials and try again.` : `Pathao ${env === "live" ? "Live" : "Sandbox"} rejected these credentials. Double-check your Client ID, Secret, Email, and Password.`
          )
        };
      }
      locations2 = storesRes.stores.map((s) => ({
        id: s.id,
        name: s.name,
        address: s.address,
        isDefault: s.isDefault
      }));
    } else {
      locations2 = [
        { id: "1", name: "Main Shop Pickup (Sandbox)", address: "Kathmandu Valley Hub", isDefault: true },
        { id: "2", name: "Branch Warehouse (Sandbox)", address: "Lalitpur Dispatch Point", isDefault: false }
      ];
    }
    const latestCfg = getStorePathao(storeId) ?? cfg;
    const matchedStore = locations2.find((s) => s.id === requestedStoreId) || locations2.find((s) => s.isDefault) || locations2[0];
    const finalStoreId = matchedStore?.id || latestCfg.pathaoStoreId || "1";
    const finalStoreName = matchedStore?.name || `Store #${finalStoreId}`;
    const finalCfg = { ...latestCfg, pathaoStoreId: finalStoreId };
    bindStorePathao(storeId, finalCfg);
    const sealedToken2 = sealConnectedPathao(finalCfg);
    const accountLabel2 = env === "live" ? wantsTokenMode ? `Pathao V2${finalCfg.refreshToken ? " (Refresh Ready)" : ""}` : finalCfg.username : hasRealCreds ? `Pathao Sandbox API${finalCfg.refreshToken ? " (Refresh Ready)" : ""}` : "Pathao Sandbox";
    return {
      ok: true,
      provider,
      env,
      connectionMode,
      accountLabel: accountLabel2,
      locationId: finalStoreId,
      locationName: finalStoreName,
      locations: locations2,
      sealedToken: sealedToken2,
      clientId: finalCfg.clientId,
      username: finalCfg.username,
      message: env === "live" ? `Connected to Pathao Parcel Live${matchedStore ? ` \xB7 ${finalStoreName}` : ""}.` : hasRealCreds ? `Connected to Pathao Sandbox API${matchedStore ? ` \xB7 ${finalStoreName}` : ""}.` : "Pathao test mode is ready for instant booking trials."
    };
  }
  const map = getTokenMap(provider);
  const existing = map.get(storeId);
  const rawToken = (input.apiToken || "").trim().slice(0, 1e3);
  const apiToken = rawToken || (existing?.env === env ? existing.apiToken : "") || (env === "sandbox" ? `sandbox-${provider}-token` : "");
  if (env === "live" && !apiToken) {
    return {
      ok: false,
      provider,
      env,
      connectionMode,
      accountLabel: "",
      locationId: "",
      locationName: "",
      locations: [],
      sealedToken: "",
      message: "",
      error: provider === "ncm" ? "Paste your NCM API token to connect." : "Paste your Upaya API key to connect."
    };
  }
  let locations = [];
  let message = "";
  if (provider === "ncm") {
    const check = await fetchNcmLocations(env, apiToken);
    if (!check.ok) {
      return {
        ok: false,
        provider,
        env,
        connectionMode,
        accountLabel: "",
        locationId: "",
        locationName: "",
        locations: [],
        sealedToken: "",
        message: "",
        error: check.error || "Could not verify NCM API token."
      };
    }
    locations = check.locations;
    message = env === "live" ? `Connected to Nepal Can Move (${locations.length} branch${locations.length === 1 ? "" : "es"} ready).` : "NCM test mode is ready for instant booking trials.";
  } else {
    const check = await verifyUpayaKey(env, apiToken);
    if (!check.ok) {
      return {
        ok: false,
        provider,
        env,
        connectionMode,
        accountLabel: "",
        locationId: "",
        locationName: "",
        locations: [],
        sealedToken: "",
        message: "",
        error: check.error || "Could not verify Upaya API key."
      };
    }
    locations = check.locations;
    message = check.message;
  }
  const chosen = locations.find((l) => l.id === input.locationId) || locations.find((l) => l.isDefault) || locations[0];
  const locationId = chosen?.id || input.locationId || "";
  const locationName = chosen?.name || input.locationName || locationId;
  const accountLabel = maskLabel(provider === "ncm" ? "NCM" : "Upaya", env, apiToken);
  const storedCfg = {
    env,
    connectionMode,
    apiToken,
    locationId,
    locationName,
    accountLabel
  };
  map.set(storeId, storedCfg);
  const sealedToken = sealCourierTokenConfig(provider, storedCfg);
  return {
    ok: true,
    provider,
    env,
    connectionMode,
    accountLabel,
    locationId,
    locationName,
    locations,
    sealedToken,
    message
  };
}
function hydrateCourierConnection(storeId, provider, sealedToken) {
  if (provider === "pathao") {
    const unsealed2 = unsealConnectedPathao(sealedToken);
    if (!unsealed2) return null;
    bindStorePathao(storeId, unsealed2);
    return getCourierStatus(storeId, "pathao");
  }
  const unsealed = unsealCourierTokenConfig(provider, sealedToken);
  if (!unsealed) return null;
  getTokenMap(provider).set(storeId, unsealed);
  return getCourierStatus(storeId, provider);
}
function disconnectCourierAccount(storeId, provider) {
  if (provider === "pathao") {
    unbindStorePathao(storeId);
    return;
  }
  getTokenMap(provider).delete(storeId);
}
async function listCourierLocations(storeId, provider) {
  if (provider === "pathao") {
    const res = await listPathaoPickupStores(storeId);
    return {
      ok: res.ok,
      isSandbox: res.isSandbox,
      locations: res.stores.map((s) => ({
        id: s.id,
        name: s.name,
        address: s.address,
        isDefault: s.isDefault
      })),
      message: res.message,
      error: res.error
    };
  }
  const cfg = getTokenMap(provider).get(storeId);
  if (!cfg) {
    return {
      ok: false,
      isSandbox: true,
      locations: [],
      message: "",
      error: `Connect ${provider === "ncm" ? "NCM" : "Upaya"} first to check pickup branches.`
    };
  }
  if (provider === "ncm") {
    const res = await fetchNcmLocations(cfg.env, cfg.apiToken);
    return {
      ok: res.ok,
      isSandbox: cfg.env !== "live",
      locations: res.locations,
      message: res.ok ? `Loaded ${res.locations.length} NCM branch${res.locations.length === 1 ? "" : "es"}.` : "",
      error: res.error
    };
  }
  return {
    ok: true,
    isSandbox: cfg.env !== "live",
    locations: [
      {
        id: cfg.locationId || "UPAYA-MAIN",
        name: cfg.locationName || "Upaya Default Pickup",
        address: cfg.env === "live" ? "Verified Upaya account" : "Test mode hub",
        isDefault: true
      }
    ],
    message: "Upaya pickup hub ready."
  };
}
async function bookCourierConsignment(provider, params) {
  if (provider === "pathao") {
    const res = await bookConsignmentWithPathao(params);
    return { ...res, provider: "pathao" };
  }
  const { storeId, orderNumber, recipientName, recipientPhone, recipientAddress, deliveryZone, amountToCollect } = params;
  const cfg = getTokenMap(provider).get(storeId);
  const isLive = cfg?.env === "live";
  if (provider === "ncm") {
    if (isLive && cfg) {
      try {
        const destBranch = params.destinationBranch?.trim() || (deliveryZone === "outside_valley" ? "POKHARA" : cfg.locationId || "TINKUNE");
        const res = await fetch(`${NCM_LIVE_BASE}/api/v1/order/create`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            Authorization: `Token ${cfg.apiToken}`
          },
          signal: AbortSignal.timeout(COURIER_FETCH_TIMEOUT_MS),
          body: JSON.stringify({
            name: recipientName.slice(0, 100),
            phone: recipientPhone.slice(0, 32),
            phone2: "",
            cod_charge: String(Math.max(0, Math.round(amountToCollect))),
            address: recipientAddress.slice(0, 220),
            fbranch: cfg.locationId || "TINKUNE",
            branch: destBranch,
            package: (params.itemDescription || orderNumber || "Parcel").slice(0, 120),
            instruction: (params.specialInstruction || "Please call before delivery").slice(0, 200),
            vref_id: orderNumber
          })
        });
        const body = await res.json().catch(() => ({}));
        const cid = body?.orderid ?? body?.id;
        if (!res.ok || !cid) {
          return {
            success: false,
            provider: "ncm",
            consignmentId: "",
            trackingNumber: "",
            deliveryFee: 0,
            orderStatus: "Error",
            trackingUrl: "",
            isSandbox: false,
            message: "",
            error: sanitizeCourierError(
              body?.detail || body?.message || body?.Error || "",
              `NCM rejected booking (status ${res.status}). Check your token and destination branch.`
            )
          };
        }
        const consignmentId3 = String(cid);
        return {
          success: true,
          provider: "ncm",
          consignmentId: consignmentId3,
          trackingNumber: consignmentId3,
          deliveryFee: deliveryZone === "outside_valley" ? 160 : 110,
          orderStatus: "Order Created",
          trackingUrl: `https://portal.nepalcanmove.com/order/track?id=${encodeURIComponent(consignmentId3)}`,
          isSandbox: false,
          message: "NCM consignment booked via Live API."
        };
      } catch (err) {
        return {
          success: false,
          provider: "ncm",
          consignmentId: "",
          trackingNumber: "",
          deliveryFee: 0,
          orderStatus: "Error",
          trackingUrl: "",
          isSandbox: false,
          message: "",
          error: sanitizeCourierError(
            err instanceof Error ? err.message : "",
            "Failed to reach Nepal Can Move API."
          )
        };
      }
    }
    const suffix2 = Math.floor(1e5 + Math.random() * 9e5);
    const consignmentId2 = `NCM-SBX-${suffix2}`;
    const deliveryFee2 = deliveryZone === "outside_valley" ? 160 : 110;
    const now2 = Date.now();
    simOrders.set(consignmentId2, {
      storeId,
      provider: "ncm",
      consignmentId: consignmentId2,
      orderNumber,
      recipientName,
      recipientAddress,
      amountToCollect,
      deliveryFee: deliveryFee2,
      createdAt: now2,
      stageIndex: 0,
      status: NCM_SIM_STAGES[0],
      stageTimestamps: { 0: now2 }
    });
    return {
      success: true,
      provider: "ncm",
      consignmentId: consignmentId2,
      trackingNumber: consignmentId2,
      deliveryFee: deliveryFee2,
      orderStatus: NCM_SIM_STAGES[0],
      trackingUrl: `https://portal.nepalcanmove.com/order/track?id=${encodeURIComponent(consignmentId2)}`,
      isSandbox: true,
      message: "NCM consignment booked in test mode."
    };
  }
  if (isLive && cfg) {
    try {
      const res = await fetch(`${UPAYA_LIVE_BASE}/api/v1/orders`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Bearer ${cfg.apiToken}`,
          "X-API-Key": cfg.apiToken
        },
        signal: AbortSignal.timeout(COURIER_FETCH_TIMEOUT_MS),
        body: JSON.stringify({
          merchant_order_id: orderNumber,
          recipient_name: recipientName.slice(0, 100),
          recipient_phone: recipientPhone.slice(0, 32),
          recipient_address: recipientAddress.slice(0, 220),
          cod_amount: Math.max(0, Math.round(amountToCollect)),
          item_quantity: Math.max(1, Math.round(Number(params.itemQuantity) || 1)),
          item_description: (params.itemDescription || "Social Shop Parcel").slice(0, 200),
          note: (params.specialInstruction || "Please call before delivery").slice(0, 200)
        })
      });
      const body = await res.json().catch(() => ({}));
      const cid = body?.data?.tracking_id || body?.data?.order_id || body?.tracking_id || body?.order_id;
      if (!res.ok || !cid) {
        return {
          success: false,
          provider: "upaya",
          consignmentId: "",
          trackingNumber: "",
          deliveryFee: 0,
          orderStatus: "Error",
          trackingUrl: "",
          isSandbox: false,
          message: "",
          error: sanitizeCourierError(
            body?.message || body?.error || "",
            `Upaya rejected booking (status ${res.status}). Check your API key or book manually.`
          )
        };
      }
      const consignmentId2 = String(cid);
      return {
        success: true,
        provider: "upaya",
        consignmentId: consignmentId2,
        trackingNumber: consignmentId2,
        deliveryFee: Number(body?.data?.delivery_fee) || (deliveryZone === "outside_valley" ? 180 : 120),
        orderStatus: "Booking Created",
        trackingUrl: `https://delivery.upaya.com.np/track/${encodeURIComponent(consignmentId2)}`,
        isSandbox: false,
        message: "Upaya delivery booked via Live API."
      };
    } catch (err) {
      return {
        success: false,
        provider: "upaya",
        consignmentId: "",
        trackingNumber: "",
        deliveryFee: 0,
        orderStatus: "Error",
        trackingUrl: "",
        isSandbox: false,
        message: "",
        error: sanitizeCourierError(
          err instanceof Error ? err.message : "",
          "Failed to reach Upaya API."
        )
      };
    }
  }
  const suffix = Math.floor(1e5 + Math.random() * 9e5);
  const consignmentId = `UPY-SBX-${suffix}`;
  const deliveryFee = deliveryZone === "outside_valley" ? 180 : 120;
  const now = Date.now();
  simOrders.set(consignmentId, {
    storeId,
    provider: "upaya",
    consignmentId,
    orderNumber,
    recipientName,
    recipientAddress,
    amountToCollect,
    deliveryFee,
    createdAt: now,
    stageIndex: 0,
    status: UPAYA_SIM_STAGES[0],
    stageTimestamps: { 0: now }
  });
  return {
    success: true,
    provider: "upaya",
    consignmentId,
    trackingNumber: consignmentId,
    deliveryFee,
    orderStatus: UPAYA_SIM_STAGES[0],
    trackingUrl: `https://delivery.upaya.com.np/track/${encodeURIComponent(consignmentId)}`,
    isSandbox: true,
    message: "Upaya delivery booked in test mode."
  };
}
async function getCourierTracking(storeId, provider, consignmentId, orderNumber = "") {
  if (provider === "pathao") {
    return getPathaoConsignmentTracking(storeId, consignmentId, orderNumber);
  }
  const label = provider === "ncm" ? "Nepal Can Move (NCM)" : "Upaya";
  const stages = provider === "ncm" ? NCM_SIM_STAGES : UPAYA_SIM_STAGES;
  const isSimulated = consignmentId.startsWith("NCM-SBX-") || consignmentId.startsWith("UPY-SBX-") || simOrders.has(consignmentId);
  const cfg = getTokenMap(provider).get(storeId);
  if (cfg?.env === "live" && !isSimulated && provider === "ncm") {
    try {
      const res = await fetch(
        `${NCM_LIVE_BASE}/api/v1/order/status?id=${encodeURIComponent(consignmentId)}`,
        {
          method: "GET",
          headers: { Accept: "application/json", Authorization: `Token ${cfg.apiToken}` },
          signal: AbortSignal.timeout(COURIER_FETCH_TIMEOUT_MS)
        }
      );
      if (res.ok) {
        const raw = await res.json().catch(() => []);
        const events = Array.isArray(raw) ? raw : [];
        const latest = events[events.length - 1]?.status || (!Array.isArray(raw) ? raw?.last_delivery_status || raw?.status : "") || "In Transit";
        return {
          consignmentId,
          orderNumber,
          courier: label,
          status: latest,
          deliveryFee: 0,
          trackingUrl: `https://portal.nepalcanmove.com/order/track?id=${encodeURIComponent(consignmentId)}`,
          isSandbox: false,
          timeline: events.length > 0 ? events.map((ev) => ({
            status: ev.status || "Update",
            time: ev.added_time ? formatTime(Date.parse(ev.added_time) || Date.now()) : formatTime(Date.now()),
            description: `${label} status update`
          })) : [{ status: latest, time: formatTime(Date.now()), description: `Live status from ${label}.` }]
        };
      }
    } catch {
      return {
        consignmentId,
        orderNumber,
        courier: label,
        status: "Unavailable",
        deliveryFee: 0,
        trackingUrl: "",
        isSandbox: false,
        timeline: [],
        error: `Could not reach ${label} for live tracking right now.`
      };
    }
  }
  let record = simOrders.get(consignmentId);
  if (record && record.storeId !== storeId) {
    return {
      consignmentId,
      orderNumber,
      courier: label,
      status: "Unavailable",
      deliveryFee: 0,
      trackingUrl: "",
      isSandbox: true,
      timeline: [],
      error: "You do not have permission to view this consignment."
    };
  }
  if (!record) {
    const now = Date.now();
    record = {
      storeId,
      provider,
      consignmentId,
      orderNumber,
      recipientName: "Customer",
      recipientAddress: "Delivery Address",
      amountToCollect: 0,
      deliveryFee: provider === "ncm" ? 110 : 120,
      createdAt: now,
      stageIndex: 0,
      status: stages[0],
      stageTimestamps: { 0: now }
    };
    simOrders.set(consignmentId, record);
  }
  const timeline = [];
  for (let i = 0; i <= record.stageIndex && i < stages.length; i++) {
    timeline.push({
      status: stages[i],
      time: formatTime(record.stageTimestamps[i] || record.createdAt),
      description: `${label} \xB7 ${stages[i]} (${consignmentId})`
    });
  }
  return {
    consignmentId,
    orderNumber: record.orderNumber || orderNumber,
    courier: label,
    status: record.status,
    deliveryFee: record.deliveryFee,
    trackingUrl: provider === "ncm" ? `https://portal.nepalcanmove.com/order/track?id=${encodeURIComponent(consignmentId)}` : `https://delivery.upaya.com.np/track/${encodeURIComponent(consignmentId)}`,
    isSandbox: true,
    timeline
  };
}
function advanceCourierSimulation(storeId, provider, consignmentId, nextStatus) {
  if (provider === "pathao") {
    const res = progressPathaoSimulationStep(storeId, consignmentId, nextStatus);
    return { ok: res.ok, status: res.status, error: res.error, httpStatus: res.httpStatus };
  }
  const stages = provider === "ncm" ? NCM_SIM_STAGES : UPAYA_SIM_STAGES;
  const record = simOrders.get(consignmentId);
  if (record && record.storeId !== storeId) {
    return { ok: false, status: "Forbidden", error: "Permission denied.", httpStatus: 403 };
  }
  if (!record) {
    return { ok: false, status: "Not Found", error: "Test shipment not found.", httpStatus: 404 };
  }
  let targetIndex = record.stageIndex + 1;
  if (nextStatus) {
    const idx = stages.indexOf(nextStatus);
    if (idx !== -1) targetIndex = idx;
  }
  if (targetIndex >= stages.length) targetIndex = stages.length - 1;
  const now = Date.now();
  for (let i = record.stageIndex + 1; i <= targetIndex; i++) {
    record.stageTimestamps[i] = now;
  }
  record.stageIndex = targetIndex;
  record.status = stages[targetIndex];
  return { ok: true, status: record.status };
}

// server/couriers/platformCredentials.ts
function readEnv(key) {
  const raw = process.env[key];
  return typeof raw === "string" ? raw.trim() : "";
}
function resolvePathaoPlatformCreds() {
  const clientId = readEnv("PATHAO_MASTER_CLIENT_ID");
  const clientSecret = readEnv("PATHAO_MASTER_CLIENT_SECRET");
  const username = readEnv("PATHAO_MASTER_USERNAME");
  const password = readEnv("PATHAO_MASTER_PASSWORD");
  if (!clientId || !clientSecret || !username || !password) return null;
  return {
    clientId,
    clientSecret,
    username,
    password,
    defaultStoreId: readEnv("PATHAO_MASTER_DEFAULT_STORE_ID") || "1"
  };
}
function resolveNcmPlatformCreds() {
  const apiToken = readEnv("NCM_MASTER_API_TOKEN");
  if (!apiToken) return null;
  return {
    apiToken,
    defaultLocationId: readEnv("NCM_MASTER_BRANCH_CODE") || "TINKUNE",
    defaultLocationName: readEnv("NCM_MASTER_BRANCH_NAME") || "Tinkune"
  };
}
function resolveUpayaPlatformCreds() {
  const apiToken = readEnv("UPAYA_MASTER_API_KEY");
  if (!apiToken) return null;
  return {
    apiToken,
    defaultLocationId: readEnv("UPAYA_MASTER_HUB_ID") || "UPAYA-MAIN",
    defaultLocationName: readEnv("UPAYA_MASTER_HUB_NAME") || "Upaya Merchant Hub"
  };
}

// server/couriers/providers/ncmAuthProvider.ts
var ncmAuthProvider = {
  provider: "ncm",
  displayName: "Nepal Can Move (NCM)",
  getCapability() {
    const liveReady = Boolean(resolveNcmPlatformCreds());
    return {
      provider: "ncm",
      displayName: "Nepal Can Move (NCM)",
      platformLiveReady: liveReady,
      supportsOneClick: true,
      authStrategies: liveReady ? ["platform_managed_live", "byo_merchant_live", "sandbox"] : ["byo_merchant_live", "sandbox"]
    };
  },
  async oneClickConnect(storeId, options) {
    const master = options.preferLiveIfAvailable ? resolveNcmPlatformCreds() : null;
    if (master) {
      const liveRes = await connectCourierAccount(storeId, "ncm", {
        env: "live",
        connectionMode: "platform_managed",
        apiToken: master.apiToken,
        locationId: master.defaultLocationId,
        locationName: master.defaultLocationName
      });
      return {
        provider: "ncm",
        ok: liveRes.ok,
        strategy: "platform_managed_live",
        env: "live",
        connectionMode: "platform_managed",
        accountLabel: "NCM Partner (Managed)",
        locationId: liveRes.locationId || master.defaultLocationId,
        locationName: liveRes.locationName || master.defaultLocationName,
        locations: liveRes.locations,
        sealedToken: liveRes.sealedToken,
        message: liveRes.ok ? `Connected to Nepal Can Move (NCM) Live \xB7 ${liveRes.locationName || master.defaultLocationName}.` : "",
        error: liveRes.error
      };
    }
    const sbxRes = await connectCourierAccount(storeId, "ncm", {
      env: "sandbox",
      connectionMode: "platform_managed"
    });
    return {
      provider: "ncm",
      ok: sbxRes.ok,
      strategy: "sandbox",
      env: "sandbox",
      connectionMode: "platform_managed",
      accountLabel: "NCM One-Click (Test Mode)",
      locationId: sbxRes.locationId,
      locationName: sbxRes.locationName,
      locations: sbxRes.locations,
      sealedToken: sbxRes.sealedToken,
      message: sbxRes.ok ? "NCM connected in test mode. Live auto-booking activates once your token or partner account is linked." : "",
      error: sbxRes.error
    };
  }
};

// server/couriers/providers/pathaoAuthProvider.ts
var PATHAO_LIVE_BASE2 = "https://api-hermes.pathao.com";
async function tryCreateOrFindPathaoPickupStore(storeId, fallbackStoreId, shopProfile) {
  const shopName = (shopProfile?.shopName || "").trim().slice(0, 50);
  const shopPhone = (shopProfile?.shopPhone || "").replace(/[^\d+]/g, "").slice(0, 15);
  const shopAddress = (shopProfile?.shopAddress || "").trim().slice(0, 120);
  if (!shopName || !shopPhone || !shopAddress) {
    return { id: fallbackStoreId, name: `Store #${fallbackStoreId}` };
  }
  const tokenRes = await getPathaoAccessToken(storeId);
  if (!tokenRes.token) {
    return { id: fallbackStoreId, name: `Store #${fallbackStoreId}` };
  }
  try {
    const res = await fetch(`${PATHAO_LIVE_BASE2}/aladdin/api/v1/stores`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${tokenRes.token}`
      },
      signal: AbortSignal.timeout(15e3),
      body: JSON.stringify({
        name: shopName,
        contact_name: shopName,
        contact_number: shopPhone,
        address: shopAddress,
        city_id: 1,
        zone_id: 1,
        area_id: 1
      })
    });
    if (res.ok) {
      const body = await res.json().catch(() => ({}));
      if (body?.data?.store_id !== void 0 && body?.data?.store_id !== null) {
        return {
          id: String(body.data.store_id),
          name: String(body.data.store_name || shopName).slice(0, 80)
        };
      }
    }
  } catch {
  }
  return { id: fallbackStoreId, name: `Store #${fallbackStoreId}` };
}
var pathaoAuthProvider = {
  provider: "pathao",
  displayName: "Pathao Parcel",
  getCapability() {
    const liveReady = Boolean(resolvePathaoPlatformCreds());
    return {
      provider: "pathao",
      displayName: "Pathao Parcel",
      platformLiveReady: liveReady,
      supportsOneClick: true,
      authStrategies: liveReady ? ["platform_managed_live", "byo_merchant_live", "sandbox"] : ["byo_merchant_live", "sandbox"]
    };
  },
  async oneClickConnect(storeId, options) {
    const master = options.preferLiveIfAvailable ? resolvePathaoPlatformCreds() : null;
    if (master) {
      const liveRes = await connectCourierAccount(storeId, "pathao", {
        env: "live",
        connectionMode: "platform_managed",
        clientId: master.clientId,
        clientSecret: master.clientSecret,
        username: master.username,
        password: master.password,
        pathaoStoreId: master.defaultStoreId
      });
      if (!liveRes.ok) {
        return {
          provider: "pathao",
          ok: false,
          strategy: "platform_managed_live",
          env: "live",
          connectionMode: "platform_managed",
          accountLabel: "",
          locationId: "",
          locationName: "",
          locations: [],
          sealedToken: "",
          message: "",
          error: liveRes.error || "Could not authenticate Pathao platform account."
        };
      }
      const provisioned = await tryCreateOrFindPathaoPickupStore(
        storeId,
        liveRes.locationId || master.defaultStoreId,
        options.shopProfile
      );
      return {
        provider: "pathao",
        ok: true,
        strategy: "platform_managed_live",
        env: "live",
        connectionMode: "platform_managed",
        accountLabel: "Pathao Partner (Managed)",
        locationId: provisioned.id,
        locationName: provisioned.name,
        locations: liveRes.locations,
        sealedToken: liveRes.sealedToken,
        message: `Connected to Pathao Parcel Live \xB7 ${provisioned.name}.`
      };
    }
    const sbxRes = await connectCourierAccount(storeId, "pathao", {
      env: "sandbox",
      connectionMode: "platform_managed"
    });
    return {
      provider: "pathao",
      ok: sbxRes.ok,
      strategy: "sandbox",
      env: "sandbox",
      connectionMode: "platform_managed",
      accountLabel: "Pathao One-Click (Test Mode)",
      locationId: sbxRes.locationId,
      locationName: sbxRes.locationName,
      locations: sbxRes.locations,
      sealedToken: sbxRes.sealedToken,
      message: sbxRes.ok ? "Pathao connected in test mode. Live auto-booking activates once your account or partner keys are linked." : "",
      error: sbxRes.error
    };
  }
};

// server/couriers/providers/upayaAuthProvider.ts
var upayaAuthProvider = {
  provider: "upaya",
  displayName: "Upaya",
  getCapability() {
    const liveReady = Boolean(resolveUpayaPlatformCreds());
    return {
      provider: "upaya",
      displayName: "Upaya",
      platformLiveReady: liveReady,
      supportsOneClick: true,
      authStrategies: liveReady ? ["platform_managed_live", "byo_merchant_live", "sandbox"] : ["byo_merchant_live", "sandbox"]
    };
  },
  async oneClickConnect(storeId, options) {
    const master = options.preferLiveIfAvailable ? resolveUpayaPlatformCreds() : null;
    if (master) {
      const liveRes = await connectCourierAccount(storeId, "upaya", {
        env: "live",
        connectionMode: "platform_managed",
        apiToken: master.apiToken,
        locationId: master.defaultLocationId,
        locationName: master.defaultLocationName
      });
      return {
        provider: "upaya",
        ok: liveRes.ok,
        strategy: "platform_managed_live",
        env: "live",
        connectionMode: "platform_managed",
        accountLabel: "Upaya Partner (Managed)",
        locationId: liveRes.locationId || master.defaultLocationId,
        locationName: liveRes.locationName || master.defaultLocationName,
        locations: liveRes.locations,
        sealedToken: liveRes.sealedToken,
        message: liveRes.ok ? `Connected to Upaya Live \xB7 ${liveRes.locationName || master.defaultLocationName}.` : "",
        error: liveRes.error
      };
    }
    const sbxRes = await connectCourierAccount(storeId, "upaya", {
      env: "sandbox",
      connectionMode: "platform_managed"
    });
    return {
      provider: "upaya",
      ok: sbxRes.ok,
      strategy: "sandbox",
      env: "sandbox",
      connectionMode: "platform_managed",
      accountLabel: "Upaya One-Click (Test Mode)",
      locationId: sbxRes.locationId,
      locationName: sbxRes.locationName,
      locations: sbxRes.locations,
      sealedToken: sbxRes.sealedToken,
      message: sbxRes.ok ? "Upaya connected in test mode. Live auto-booking activates once your API key or partner account is linked." : "",
      error: sbxRes.error
    };
  }
};

// server/couriers/registry.ts
var COURIER_AUTH_REGISTRY = {
  pathao: pathaoAuthProvider,
  ncm: ncmAuthProvider,
  upaya: upayaAuthProvider
};
function getCourierAuthProvider(provider) {
  return COURIER_AUTH_REGISTRY[provider];
}
function listCourierCapabilities() {
  return Object.values(COURIER_AUTH_REGISTRY).map(
    (adapter) => adapter.getCapability()
  );
}

// server/couriers/connectService.ts
async function connectSelectedCouriers(options) {
  const uniqueProviders = Array.from(new Set(options.providers));
  const preferLiveIfAvailable = options.preferLiveIfAvailable !== false;
  const results = await Promise.all(
    uniqueProviders.map(async (provider) => {
      const adapter = getCourierAuthProvider(provider);
      try {
        return await adapter.oneClickConnect(options.storeId, {
          preferLiveIfAvailable,
          shopProfile: options.shopProfile
        });
      } catch {
        return {
          provider,
          ok: false,
          strategy: preferLiveIfAvailable ? "platform_managed_live" : "sandbox",
          env: preferLiveIfAvailable ? "live" : "sandbox",
          connectionMode: "platform_managed",
          accountLabel: "",
          locationId: "",
          locationName: "",
          locations: [],
          sealedToken: "",
          message: "",
          error: `Could not connect ${adapter.displayName}. Please try again.`
        };
      }
    })
  );
  const connectedCount = results.filter((r) => r.ok).length;
  const failedCount = results.length - connectedCount;
  return {
    ok: connectedCount > 0 && failedCount === 0,
    results,
    connectedCount,
    failedCount
  };
}

// server/routes/courierRoutes.ts
function registerCourierRoutes(app, deps) {
  const { verifyStoreAccess: verifyStoreAccess2 } = deps;
  app.get("/api/couriers/capabilities", async (req, res) => {
    const access = await verifyStoreAccess2(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    res.json({ ok: true, providers: listCourierCapabilities() });
  });
  app.post("/api/couriers/connect-batch", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error, results: [] });
      return;
    }
    const rawList = Array.isArray(body?.providers) ? body.providers : [];
    const validProviders = [];
    for (const item of rawList) {
      if (isCourierProviderId(item) && !validProviders.includes(item)) {
        validProviders.push(item);
      }
    }
    if (validProviders.length === 0) {
      res.status(400).json({
        ok: false,
        error: "Select at least one supported shipping provider to connect.",
        results: []
      });
      return;
    }
    if (validProviders.length > 6) {
      res.status(400).json({
        ok: false,
        error: "Too many shipping providers selected at once.",
        results: []
      });
      return;
    }
    const result = await connectSelectedCouriers({
      storeId: access.storeId,
      providers: validProviders,
      preferLiveIfAvailable: body?.preferLiveIfAvailable !== false,
      shopProfile: {
        shopName: typeof body?.shopName === "string" ? body.shopName.trim().slice(0, 80) : "",
        shopPhone: typeof body?.shopPhone === "string" ? body.shopPhone.trim().slice(0, 32) : "",
        shopAddress: typeof body?.shopAddress === "string" ? body.shopAddress.trim().slice(0, 220) : ""
      }
    });
    if (result.connectedCount === 0) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });
  app.get("/api/couriers/:provider/status", async (req, res) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ error: "Unsupported courier provider." });
      return;
    }
    const access = await verifyStoreAccess2(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    res.json(getCourierStatus(access.storeId, provider));
  });
  app.post("/api/couriers/:provider/connect", async (req, res) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ ok: false, error: "Unsupported courier provider." });
      return;
    }
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const result = await connectCourierAccount(access.storeId, provider, {
      env: body?.env === "live" ? "live" : "sandbox",
      authMode: body?.authMode === "token" || body?.authMode === "oauth" ? body.authMode : void 0,
      accessToken: typeof body?.accessToken === "string" ? body.accessToken : "",
      apiKey: typeof body?.apiKey === "string" ? body.apiKey : "",
      refreshToken: typeof body?.refreshToken === "string" ? body.refreshToken : "",
      clientId: typeof body?.clientId === "string" ? body.clientId : "",
      clientSecret: typeof body?.clientSecret === "string" ? body.clientSecret : "",
      username: typeof body?.username === "string" ? body.username : "",
      password: typeof body?.password === "string" ? body.password : "",
      pathaoStoreId: typeof body?.pathaoStoreId === "string" ? body.pathaoStoreId : "",
      apiToken: typeof body?.apiToken === "string" ? body.apiToken : "",
      locationId: typeof body?.locationId === "string" ? body.locationId : "",
      locationName: typeof body?.locationName === "string" ? body.locationName : ""
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });
  app.post("/api/couriers/:provider/hydrate", async (req, res) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ ok: false, error: "Unsupported courier provider." });
      return;
    }
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const sealed = typeof body?.sealedToken === "string" ? body.sealedToken : "";
    if (!sealed) {
      res.status(400).json({ ok: false, error: "Missing sealed credentials." });
      return;
    }
    const summary = hydrateCourierConnection(access.storeId, provider, sealed);
    if (!summary) {
      res.status(400).json({
        ok: false,
        error: "Could not restore saved courier credentials. Please reconnect.",
        keyMismatch: true
      });
      return;
    }
    res.json({ ok: true, ...summary });
  });
  app.get("/api/couriers/:provider/locations", async (req, res) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ ok: false, error: "Unsupported courier provider." });
      return;
    }
    const access = await verifyStoreAccess2(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const result = await listCourierLocations(access.storeId, provider);
    if (!result.ok) {
      res.status(502).json(result);
      return;
    }
    res.json(result);
  });
  app.post("/api/couriers/:provider/book", async (req, res) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ success: false, error: "Unsupported courier provider." });
      return;
    }
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ success: false, error: access.error });
      return;
    }
    const rawAmount = body?.amountToCollect === void 0 || body?.amountToCollect === null || body?.amountToCollect === "" ? 0 : Number(body.amountToCollect);
    if (!Number.isFinite(rawAmount) || rawAmount < 0 || rawAmount > 1e7) {
      res.status(400).json({
        success: false,
        error: "COD amount must be a valid non-negative number."
      });
      return;
    }
    const rawZone = typeof body?.deliveryZone === "string" ? body.deliveryZone.trim() : "inside_valley";
    const deliveryZone = rawZone === "outside_valley" || rawZone === "pickup" ? rawZone : "inside_valley";
    const rawQty = Number(body?.itemQuantity);
    const itemQuantity = Number.isFinite(rawQty) ? Math.min(1e3, Math.max(1, Math.round(rawQty))) : 1;
    const result = await bookCourierConsignment(provider, {
      storeId: access.storeId,
      orderId: typeof body?.orderId === "string" ? body.orderId.trim().slice(0, 128) : "",
      orderNumber: typeof body?.orderNumber === "string" ? body.orderNumber.trim().slice(0, 40) : "ORD-1001",
      recipientName: typeof body?.recipientName === "string" ? body.recipientName.trim().slice(0, 100) : "Customer",
      recipientPhone: typeof body?.recipientPhone === "string" ? body.recipientPhone.trim().slice(0, 32) : "",
      recipientAddress: typeof body?.recipientAddress === "string" ? body.recipientAddress.trim().slice(0, 220) : "Kathmandu",
      deliveryZone,
      destinationBranch: typeof body?.destinationBranch === "string" ? body.destinationBranch.trim().slice(0, 80) : "",
      amountToCollect: Math.round(rawAmount * 100) / 100,
      itemQuantity,
      itemDescription: typeof body?.itemDescription === "string" ? body.itemDescription.trim().slice(0, 200) : "Social Store Parcel",
      specialInstruction: typeof body?.specialInstruction === "string" ? body.specialInstruction.trim().slice(0, 200) : ""
    });
    if (!result.success) {
      res.status(502).json(result);
      return;
    }
    res.json(result);
  });
  app.get("/api/couriers/:provider/track", async (req, res) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ error: "Unsupported courier provider." });
      return;
    }
    const access = await verifyStoreAccess2(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const consignmentId = typeof req.query.consignmentId === "string" ? req.query.consignmentId.trim().slice(0, 120) : "";
    const orderNumber = typeof req.query.orderNumber === "string" ? req.query.orderNumber.trim().slice(0, 40) : "";
    if (!consignmentId) {
      res.status(400).json({ error: "Missing consignmentId." });
      return;
    }
    const info = await getCourierTracking(access.storeId, provider, consignmentId, orderNumber);
    if (info.isSandbox && info.status === "Unavailable" && info.error) {
      res.status(403).json(info);
      return;
    }
    res.json(info);
  });
  app.post("/api/couriers/:provider/simulate-step", async (req, res) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ ok: false, error: "Unsupported courier provider." });
      return;
    }
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const consignmentId = typeof body?.consignmentId === "string" ? body.consignmentId.trim().slice(0, 120) : "";
    const nextStatus = typeof body?.nextStatus === "string" ? body.nextStatus.trim().slice(0, 80) : void 0;
    if (!consignmentId) {
      res.status(400).json({ ok: false, error: "Missing consignmentId." });
      return;
    }
    const progressed = advanceCourierSimulation(access.storeId, provider, consignmentId, nextStatus);
    if (!progressed.ok) {
      res.status(progressed.httpStatus ?? 403).json({
        ok: false,
        error: progressed.error || "Could not update consignment."
      });
      return;
    }
    const info = await getCourierTracking(access.storeId, provider, consignmentId);
    res.json({ ok: true, tracking: info });
  });
  app.post("/api/couriers/:provider/disconnect", async (req, res) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ ok: false, error: "Unsupported courier provider." });
      return;
    }
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    disconnectCourierAccount(access.storeId, provider);
    res.json({ ok: true });
  });
}

// server/routes/pathaoRoutes.ts
function registerPathaoRoutes(app, deps) {
  const { verifyStoreAccess: verifyStoreAccess2 } = deps;
  app.get("/api/pathao/status", async (req, res) => {
    const access = await verifyStoreAccess2(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const cfg = getStorePathao(access.storeId);
    res.json({
      configured: Boolean(cfg),
      env: cfg?.env ?? "sandbox",
      authMode: cfg?.authMode ?? "oauth",
      hasRefreshToken: Boolean(cfg?.refreshToken),
      clientId: cfg?.clientId ?? "",
      username: cfg?.username ?? "",
      pathaoStoreId: cfg?.pathaoStoreId ?? ""
    });
  });
  app.post("/api/pathao/connect", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const env = body?.env === "live" ? "live" : "sandbox";
    const existing = getStorePathao(storeId);
    const rawAccess = typeof body?.accessToken === "string" && body.accessToken.trim() ? body.accessToken.trim().slice(0, 4e3) : typeof body?.apiKey === "string" && body.apiKey.trim() ? body.apiKey.trim().slice(0, 4e3) : "";
    const rawRefresh = typeof body?.refreshToken === "string" && body.refreshToken.trim() ? body.refreshToken.trim().slice(0, 4e3) : "";
    const clientId = typeof body?.clientId === "string" ? body.clientId.trim().slice(0, 80) : "";
    const clientSecret = typeof body?.clientSecret === "string" && body.clientSecret.trim() ? body.clientSecret.trim() : existing?.clientSecret || "";
    const username = typeof body?.username === "string" ? body.username.trim().slice(0, 160) : "";
    const password = typeof body?.password === "string" && body.password.trim() ? body.password.trim() : existing?.password || "";
    const pathaoStoreId = typeof body?.pathaoStoreId === "string" ? body.pathaoStoreId.trim().slice(0, 80) : "";
    const wantsTokenMode = body?.authMode === "token" || Boolean(rawAccess || rawRefresh);
    const accessToken = rawAccess || (wantsTokenMode ? existing?.accessToken || "" : "");
    const refreshToken = rawRefresh || (wantsTokenMode ? existing?.refreshToken || "" : "");
    if (env === "live") {
      if (wantsTokenMode) {
        if (!accessToken && !(refreshToken && clientId && clientSecret)) {
          res.status(400).json({
            ok: false,
            error: "Pathao API Key (or Refresh Token with Client ID & Secret) is required for Live mode."
          });
          return;
        }
      } else if (!clientId || !clientSecret || !username || !password) {
        res.status(400).json({
          ok: false,
          error: "API Key & Refresh Token (or Client ID, Client Secret, Account Email & Password) are required for Pathao Live mode."
        });
        return;
      }
    }
    const cfg = wantsTokenMode ? {
      env,
      authMode: "token",
      clientId,
      clientSecret,
      username,
      password,
      accessToken: accessToken || (env === "sandbox" ? "sandbox-pathao-token" : void 0),
      refreshToken: refreshToken || void 0,
      pathaoStoreId: pathaoStoreId || "1",
      cachedToken: accessToken || void 0
    } : {
      env,
      authMode: "oauth",
      clientId: clientId || "sandbox-merchant-client",
      clientSecret: clientSecret || "sandbox-client-secret",
      username: username || "merchant@socialdesk.store",
      password,
      pathaoStoreId: pathaoStoreId || "1"
    };
    bindStorePathao(storeId, cfg);
    const sealedToken = sealConnectedPathao(cfg);
    res.json({
      ok: true,
      configured: true,
      env: cfg.env,
      authMode: cfg.authMode,
      hasRefreshToken: Boolean(cfg.refreshToken),
      clientId: cfg.clientId,
      username: cfg.username,
      pathaoStoreId: cfg.pathaoStoreId,
      sealedToken
    });
  });
  app.post("/api/pathao/hydrate", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { storeId } = access;
    const sealed = typeof body?.sealedToken === "string" ? body.sealedToken : "";
    if (!sealed) {
      res.status(400).json({ error: "Missing sealedToken" });
      return;
    }
    const unsealed = unsealConnectedPathao(sealed);
    if (!unsealed) {
      res.status(400).json({
        error: "Could not decrypt Pathao sealed credentials.",
        keyMismatch: true
      });
      return;
    }
    bindStorePathao(storeId, unsealed);
    res.json({
      ok: true,
      env: unsealed.env,
      clientId: unsealed.clientId,
      username: unsealed.username,
      pathaoStoreId: unsealed.pathaoStoreId
    });
  });
  app.post("/api/pathao/disconnect", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    unbindStorePathao(access.storeId);
    res.json({ ok: true });
  });
  app.get("/api/pathao/stores", async (req, res) => {
    const access = await verifyStoreAccess2(req, req.query.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const result = await listPathaoPickupStores(access.storeId);
    if (!result.ok) {
      res.status(502).json(result);
      return;
    }
    res.json(result);
  });
  app.post("/api/pathao/book-consignment", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ success: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const orderId = typeof body?.orderId === "string" ? body.orderId.trim().slice(0, 128) : "";
    const orderNumber = typeof body?.orderNumber === "string" ? body.orderNumber.trim().slice(0, 40) : "ORD-1001";
    const recipientName = typeof body?.recipientName === "string" ? body.recipientName.trim().slice(0, 100) : "Customer";
    const recipientPhone = typeof body?.recipientPhone === "string" ? body.recipientPhone.trim().slice(0, 32) : "";
    const recipientAddress = typeof body?.recipientAddress === "string" ? body.recipientAddress.trim().slice(0, 220) : "Kathmandu";
    const rawZone = typeof body?.deliveryZone === "string" ? body.deliveryZone.trim() : "inside_valley";
    const deliveryZone = rawZone === "outside_valley" || rawZone === "pickup" ? rawZone : "inside_valley";
    const rawAmount = body?.amountToCollect === void 0 || body?.amountToCollect === null || body?.amountToCollect === "" ? 0 : Number(body.amountToCollect);
    if (!Number.isFinite(rawAmount) || rawAmount < 0 || rawAmount > 1e7) {
      res.status(400).json({
        success: false,
        error: "amountToCollect must be a valid non-negative number."
      });
      return;
    }
    const amountToCollect = Math.round(rawAmount * 100) / 100;
    const rawQty = Number(body?.itemQuantity);
    const itemQuantity = Number.isFinite(rawQty) ? Math.min(1e3, Math.max(1, Math.round(rawQty))) : 1;
    const itemDescription = typeof body?.itemDescription === "string" ? body.itemDescription.trim().slice(0, 200) : "Social Store Parcel";
    const specialInstruction = typeof body?.specialInstruction === "string" ? body.specialInstruction.trim().slice(0, 200) : "";
    const result = await bookConsignmentWithPathao({
      storeId,
      orderId,
      orderNumber,
      recipientName,
      recipientPhone,
      recipientAddress,
      deliveryZone,
      amountToCollect,
      itemQuantity,
      itemDescription,
      specialInstruction
    });
    if (!result.success) {
      res.status(502).json(result);
      return;
    }
    res.json(result);
  });
  app.get("/api/pathao/track", async (req, res) => {
    const access = await verifyStoreAccess2(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const consignmentId = typeof req.query.consignmentId === "string" ? req.query.consignmentId.trim().slice(0, 120) : "";
    const orderNumber = typeof req.query.orderNumber === "string" ? req.query.orderNumber.trim().slice(0, 40) : "";
    if (!consignmentId) {
      res.status(400).json({ error: "Missing consignmentId query parameter." });
      return;
    }
    const info = await getPathaoConsignmentTracking(access.storeId, consignmentId, orderNumber);
    if (info.isSandbox && info.status === "Unavailable" && info.error) {
      res.status(403).json(info);
      return;
    }
    res.json(info);
  });
  app.post("/api/pathao/simulate-step", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const consignmentId = typeof body?.consignmentId === "string" ? body.consignmentId.trim().slice(0, 120) : "";
    const nextStatus = typeof body?.nextStatus === "string" ? body.nextStatus.trim().slice(0, 80) : void 0;
    if (!consignmentId) {
      res.status(400).json({ error: "Missing consignmentId." });
      return;
    }
    const progressed = progressPathaoSimulationStep(access.storeId, consignmentId, nextStatus);
    if (!progressed.ok) {
      res.status(progressed.httpStatus ?? 403).json({
        ok: false,
        error: progressed.error || "Could not update consignment."
      });
      return;
    }
    const info = await getPathaoConsignmentTracking(access.storeId, consignmentId);
    res.json({ ok: progressed.ok, tracking: info });
  });
}

// server/pushNotifications.ts
import { generateVAPIDKeys, sendNotification, setVapidDetails } from "web-push";
var MAX_SUBSCRIPTIONS_PER_STORE = 100;
var subscriptionStore = /* @__PURE__ */ new Map();
var cachedVapidState = null;
var vapidConfigured = false;
function isPlaceholderSecret(val) {
  if (!val) return true;
  const trimmed = val.trim();
  return !trimmed || trimmed.startsWith("MY_");
}
function resolveVapidState() {
  if (cachedVapidState) return cachedVapidState;
  const envPub = process.env["VAPID_PUBLIC_KEY"]?.trim();
  const envPriv = process.env["VAPID_PRIVATE_KEY"]?.trim();
  const rawSubject = process.env["VAPID_SUBJECT"]?.trim();
  const subject = rawSubject && (rawSubject.startsWith("mailto:") || rawSubject.startsWith("https://")) ? rawSubject : "mailto:support@socialdesk.app";
  if (!isPlaceholderSecret(envPub) && !isPlaceholderSecret(envPriv) && envPub && envPriv) {
    cachedVapidState = {
      publicKey: envPub,
      privateKey: envPriv,
      subject,
      persistent: true
    };
  } else {
    const generated = generateVAPIDKeys();
    cachedVapidState = {
      publicKey: generated.publicKey,
      privateKey: generated.privateKey,
      subject,
      persistent: false
    };
  }
  return cachedVapidState;
}
function ensureWebPushConfigured() {
  const state = resolveVapidState();
  if (!vapidConfigured) {
    setVapidDetails(state.subject, state.publicKey, state.privateKey);
    vapidConfigured = true;
  }
  return state;
}
function sanitizePushUrl(rawUrl) {
  if (typeof rawUrl !== "string") return "/";
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "/";
  return trimmed.slice(0, 240);
}
function normalizePushSubscriptionInput(raw) {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw;
  if (typeof obj.endpoint !== "string") return null;
  const trimmedEndpoint = obj.endpoint.trim();
  if (!trimmedEndpoint || trimmedEndpoint.length > 2048) return null;
  try {
    const parsed = new URL(trimmedEndpoint);
    if (parsed.protocol !== "https:") return null;
  } catch {
    return null;
  }
  const p256dh = typeof obj.keys?.p256dh === "string" ? obj.keys.p256dh.trim() : "";
  const auth = typeof obj.keys?.auth === "string" ? obj.keys.auth.trim() : "";
  if (!p256dh || !auth || p256dh.length > 512 || auth.length > 512) return null;
  return {
    endpoint: trimmedEndpoint,
    keys: { p256dh, auth }
  };
}
function upsertPushSubscription(targetMap, input) {
  let storeSubs = targetMap.get(input.storeId);
  if (!storeSubs) {
    storeSubs = /* @__PURE__ */ new Map();
    targetMap.set(input.storeId, storeSubs);
  }
  const existing = storeSubs.get(input.subscription.endpoint);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  if (!existing && storeSubs.size >= MAX_SUBSCRIPTIONS_PER_STORE) {
    const oldestKey = storeSubs.keys().next().value;
    if (oldestKey) storeSubs.delete(oldestKey);
  }
  const record = {
    endpoint: input.subscription.endpoint,
    keys: input.subscription.keys,
    uid: input.uid,
    storeId: input.storeId,
    userAgent: (input.userAgent || "").trim().slice(0, 180),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now
  };
  storeSubs.set(record.endpoint, record);
  return record;
}
function removePushSubscription(targetMap, params) {
  const storeSubs = targetMap.get(params.storeId);
  if (!storeSubs) return 0;
  let removed = 0;
  if (params.endpoint) {
    const record = storeSubs.get(params.endpoint);
    if (record && record.uid === params.uid) {
      storeSubs.delete(params.endpoint);
      removed = 1;
    }
  } else {
    for (const [endpoint, record] of storeSubs.entries()) {
      if (record.uid === params.uid) {
        storeSubs.delete(endpoint);
        removed += 1;
      }
    }
  }
  if (storeSubs.size === 0) {
    targetMap.delete(params.storeId);
  }
  return removed;
}
function buildIncomingMessagePushPayload(event) {
  const channelLabel = event.channel === "instagram" ? "Instagram" : event.channel === "whatsapp" ? "WhatsApp" : "Facebook";
  const kindLabel = event.sourceType === "comment" ? "comment" : "message";
  const cleanSender = event.senderName.trim().slice(0, 48) || "Customer";
  const cleanSnippet = event.text.replace(/\s+/g, " ").trim().slice(0, 110);
  return {
    title: `${channelLabel} ${kindLabel} \xB7 ${cleanSender}`,
    body: cleanSnippet || "Sent a new inquiry in your inbox.",
    url: sanitizePushUrl(
      event.conversationId ? `/?tab=inbox&conv=${encodeURIComponent(event.conversationId)}` : "/?tab=inbox"
    ),
    tag: `msg-${event.channel}-${cleanSender.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 18) || "chat"}`
  };
}
function buildNewOrderPushPayload(input) {
  const cleanCustomer = input.customerName.trim().slice(0, 48) || "A customer";
  const cleanProduct = input.productName.trim().slice(0, 64) || "an item";
  const qty = Math.max(1, Math.min(999, Math.round(Number(input.qty) || 1)));
  const cleanCode = input.submissionCode?.trim().slice(0, 24);
  const paymentNote = input.paymentMethod === "esewa" ? " \xB7 eSewa paid" : input.paymentMethod === "khalti" ? " \xB7 Khalti paid" : input.paymentMethod === "qr_prepaid" ? " \xB7 QR Pay" : " \xB7 COD";
  return {
    title: `New Checkout Order${cleanCode ? ` (${cleanCode})` : ""}`,
    body: `${cleanCustomer} ordered ${qty} \xD7 ${cleanProduct}${paymentNote}`,
    url: sanitizePushUrl("/?tab=orders"),
    tag: cleanCode ? `order-${cleanCode}` : "order-new-checkout"
  };
}
function getStorePushSubscriberCount(storeId) {
  return subscriptionStore.get(storeId)?.size ?? 0;
}
function hasUidPushSubscription(storeId, uid) {
  const subs = subscriptionStore.get(storeId);
  if (!subs) return false;
  for (const rec of subs.values()) {
    if (rec.uid === uid) return true;
  }
  return false;
}
function registerStorePushSubscription(input) {
  return upsertPushSubscription(subscriptionStore, input);
}
function unregisterStorePushSubscription(params) {
  return removePushSubscription(subscriptionStore, params);
}
async function sendStorePushNotification(storeId, payload, options) {
  const subsMap = subscriptionStore.get(storeId);
  if (!subsMap || subsMap.size === 0) {
    return { sent: 0, failed: 0, pruned: 0 };
  }
  ensureWebPushConfigured();
  const bodyStr = JSON.stringify({
    title: payload.title.slice(0, 100),
    body: payload.body.slice(0, 220),
    url: sanitizePushUrl(payload.url),
    tag: payload.tag.slice(0, 80)
  });
  let sent = 0;
  let failed = 0;
  let pruned = 0;
  const targets = Array.from(subsMap.values()).filter(
    (rec) => !options?.onlyUid || rec.uid === options.onlyUid
  );
  await Promise.all(
    targets.map(async (record) => {
      try {
        await sendNotification(
          {
            endpoint: record.endpoint,
            keys: record.keys
          },
          bodyStr,
          { TTL: 3600 }
        );
        sent += 1;
      } catch (err) {
        const statusCode = typeof err === "object" && err !== null && "statusCode" in err ? Number(err.statusCode) : 0;
        if (statusCode === 404 || statusCode === 410) {
          subsMap.delete(record.endpoint);
          pruned += 1;
        } else {
          failed += 1;
        }
      }
    })
  );
  if (subsMap.size === 0) {
    subscriptionStore.delete(storeId);
  }
  return { sent, failed, pruned };
}

// server/routes/pushRoutes.ts
var CHECKOUT_NOTIFY_RATE_WINDOW_MS = 6e4;
var CHECKOUT_NOTIFY_MAX_PER_IP = 15;
var checkoutRateMap = /* @__PURE__ */ new Map();
var recentCheckoutCodes = /* @__PURE__ */ new Map();
function checkCheckoutNotifyRateLimit(ip, dedupKey) {
  const now = Date.now();
  if (recentCheckoutCodes.size > 500) {
    for (const [k, ts] of recentCheckoutCodes.entries()) {
      if (now - ts > 10 * 6e4) recentCheckoutCodes.delete(k);
    }
  }
  const existingCodeTs = recentCheckoutCodes.get(dedupKey);
  if (existingCodeTs && now - existingCodeTs < 10 * 6e4) {
    return false;
  }
  const entry = checkoutRateMap.get(ip) ?? { windowStart: now, count: 0 };
  if (now - entry.windowStart >= CHECKOUT_NOTIFY_RATE_WINDOW_MS) {
    entry.windowStart = now;
    entry.count = 0;
  }
  if (entry.count >= CHECKOUT_NOTIFY_MAX_PER_IP) {
    checkoutRateMap.set(ip, entry);
    return false;
  }
  entry.count += 1;
  checkoutRateMap.set(ip, entry);
  recentCheckoutCodes.set(dedupKey, now);
  return true;
}
function registerPushRoutes(app, deps) {
  const { verifyStoreAccess: verifyStoreAccess2 } = deps;
  app.get("/api/push/vapid-key", async (req, res) => {
    const access = await verifyStoreAccess2(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const vapid = resolveVapidState();
    res.json({
      ok: true,
      publicKey: vapid.publicKey,
      persistent: vapid.persistent,
      subscribed: hasUidPushSubscription(access.storeId, access.uid),
      storeSubscriberCount: getStorePushSubscriberCount(access.storeId)
    });
  });
  app.post("/api/push/subscribe", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const normalized = normalizePushSubscriptionInput(body?.subscription);
    if (!normalized) {
      res.status(400).json({ ok: false, error: "Invalid Web Push subscription payload." });
      return;
    }
    registerStorePushSubscription({
      storeId: access.storeId,
      uid: access.uid,
      userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "",
      subscription: normalized
    });
    res.json({
      ok: true,
      subscribed: true,
      storeSubscriberCount: getStorePushSubscriberCount(access.storeId)
    });
  });
  app.post("/api/push/unsubscribe", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : void 0;
    const removed = unregisterStorePushSubscription({
      storeId: access.storeId,
      uid: access.uid,
      endpoint
    });
    res.json({
      ok: true,
      removed,
      subscribed: hasUidPushSubscription(access.storeId, access.uid),
      storeSubscriberCount: getStorePushSubscriberCount(access.storeId)
    });
  });
  app.post("/api/push/test", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const result = await sendStorePushNotification(
      access.storeId,
      {
        title: "SocialDesk AI \xB7 Alerts Ready",
        body: "You will receive instant alerts here when new DMs, comments, or checkout orders arrive.",
        url: "/?tab=inbox",
        tag: "socialdesk-test-alert"
      },
      { onlyUid: access.uid }
    );
    res.json({ ok: true, ...result });
  });
  app.post("/api/push/notify-checkout", async (req, res) => {
    const body = req.body;
    const storeId = typeof body?.storeId === "string" ? body.storeId.trim() : "";
    const submissionCode = typeof body?.submissionCode === "string" ? body.submissionCode.trim() : "";
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(storeId)) {
      res.status(400).json({ ok: false, error: "Invalid storeId." });
      return;
    }
    if (!/^[a-zA-Z0-9_-]{3,40}$/.test(submissionCode)) {
      res.status(400).json({ ok: false, error: "Invalid submissionCode." });
      return;
    }
    const clientIp = req.ip || "unknown";
    if (!checkCheckoutNotifyRateLimit(clientIp, `${storeId}:${submissionCode}`)) {
      res.json({ ok: true, skipped: true });
      return;
    }
    const customerName = typeof body?.customerName === "string" ? body.customerName.trim().slice(0, 48) : "Customer";
    const productName = typeof body?.productName === "string" ? body.productName.trim().slice(0, 64) : "Product";
    const paymentMethod = typeof body?.paymentMethod === "string" ? body.paymentMethod.trim().slice(0, 24) : "cod";
    const qty = Math.max(1, Math.min(999, Math.round(Number(body?.qty) || 1)));
    const payload = buildNewOrderPushPayload({
      customerName,
      productName,
      submissionCode,
      paymentMethod,
      qty
    });
    const result = await sendStorePushNotification(storeId, payload);
    res.json({ ok: true, ...result });
  });
}

// server/abandonedCheckouts.ts
var DRAFT_TTL_MS = 48 * 60 * 60 * 1e3;
var MAX_DRAFTS_PER_STORE = 80;
var draftStore = /* @__PURE__ */ new Map();
function normalizeDraftPhoneDigits(phone) {
  return phone.replace(/\D/g, "");
}
function isValidDraftId(raw) {
  return typeof raw === "string" && /^[a-zA-Z0-9_-]{8,80}$/.test(raw.trim());
}
function pruneExpiredDrafts(storeMap, storeId, now = Date.now()) {
  const bucket = storeMap.get(storeId);
  if (!bucket) return;
  for (const [id, rec] of bucket.entries()) {
    if (now - rec.updatedAt > DRAFT_TTL_MS) {
      bucket.delete(id);
    }
  }
  if (bucket.size === 0) {
    storeMap.delete(storeId);
  }
}
function upsertAbandonedDraftInMap(storeMap, input, now = Date.now()) {
  const digits = normalizeDraftPhoneDigits(input.customerPhone);
  if (digits.length < 7) return null;
  pruneExpiredDrafts(storeMap, input.storeId, now);
  let bucket = storeMap.get(input.storeId);
  if (!bucket) {
    bucket = /* @__PURE__ */ new Map();
    storeMap.set(input.storeId, bucket);
  }
  const existing = bucket.get(input.draftId);
  if (!existing && bucket.size >= MAX_DRAFTS_PER_STORE) {
    const oldestKey = bucket.keys().next().value;
    if (oldestKey) bucket.delete(oldestKey);
  }
  const record = {
    ...input,
    customerName: input.customerName.trim().slice(0, 80),
    customerPhone: input.customerPhone.trim().slice(0, 32),
    productName: input.productName.trim().slice(0, 120) || "Product",
    selectedVariant: input.selectedVariant?.trim().slice(0, 80) || void 0,
    shippingAddress: input.shippingAddress.trim().slice(0, 240),
    qty: Math.max(1, Math.min(100, Math.round(Number(input.qty) || 1))),
    total: Math.max(0, Math.min(1e7, Math.round((Number(input.total) || 0) * 100) / 100)),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now
  };
  bucket.set(record.draftId, record);
  return record;
}
function removeAbandonedDraftInMap(storeMap, storeId, draftId) {
  const bucket = storeMap.get(storeId);
  if (!bucket) return false;
  const deleted = bucket.delete(draftId);
  if (bucket.size === 0) {
    storeMap.delete(storeId);
  }
  return deleted;
}
function listAbandonedDraftsFromMap(storeMap, storeId, now = Date.now(), minAgeMs = 0) {
  pruneExpiredDrafts(storeMap, storeId, now);
  const bucket = storeMap.get(storeId);
  if (!bucket) return [];
  return Array.from(bucket.values()).filter((d) => now - d.updatedAt >= minAgeMs).sort((a, b) => b.updatedAt - a.updatedAt);
}
function upsertAbandonedDraft(input) {
  return upsertAbandonedDraftInMap(draftStore, input);
}
function removeAbandonedDraft(storeId, draftId) {
  return removeAbandonedDraftInMap(draftStore, storeId, draftId);
}
function listAbandonedDrafts(storeId) {
  return listAbandonedDraftsFromMap(draftStore, storeId, Date.now(), 0);
}

// server/routes/checkoutDraftRoutes.ts
var DRAFT_RATE_WINDOW_MS = 6e4;
var DRAFT_MAX_PER_IP = 25;
var draftRateMap = /* @__PURE__ */ new Map();
function allowDraftWrite(ip) {
  const now = Date.now();
  const entry = draftRateMap.get(ip) ?? { windowStart: now, count: 0 };
  if (now - entry.windowStart >= DRAFT_RATE_WINDOW_MS) {
    entry.windowStart = now;
    entry.count = 0;
  }
  if (entry.count >= DRAFT_MAX_PER_IP) {
    draftRateMap.set(ip, entry);
    return false;
  }
  entry.count += 1;
  draftRateMap.set(ip, entry);
  return true;
}
var VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;
var VALID_ZONES = /* @__PURE__ */ new Set(["inside_valley", "outside_valley", "pickup"]);
var VALID_CHANNELS = /* @__PURE__ */ new Set(["facebook", "instagram", "whatsapp", "web"]);
var VALID_CURRENCIES = /* @__PURE__ */ new Set(["USD", "EUR", "GBP", "INR", "NPR", "PHP", "SGD", "AUD"]);
function registerCheckoutDraftRoutes(app, deps) {
  const { verifyStoreAccess: verifyStoreAccess2 } = deps;
  app.post("/api/checkout-drafts", (req, res) => {
    const clientIp = req.ip || "unknown";
    if (!allowDraftWrite(clientIp)) {
      res.status(429).json({ ok: false, error: "Too many updates. Please slow down." });
      return;
    }
    const body = req.body;
    const storeId = typeof body?.storeId === "string" ? body.storeId.trim() : "";
    const productId = typeof body?.productId === "string" ? body.productId.trim() : "";
    const rawDraftId = typeof body?.draftId === "string" ? body.draftId.trim() : "";
    const customerPhone = typeof body?.customerPhone === "string" ? body.customerPhone.trim().slice(0, 32) : "";
    if (!VALID_ID.test(storeId) || !VALID_ID.test(productId) || !isValidDraftId(rawDraftId)) {
      res.status(400).json({ ok: false, error: "Invalid checkout draft identifiers." });
      return;
    }
    if (normalizeDraftPhoneDigits(customerPhone).length < 7) {
      res.json({ ok: true, skipped: true });
      return;
    }
    const rawZone = typeof body?.deliveryZone === "string" ? body.deliveryZone : "inside_valley";
    const deliveryZone = VALID_ZONES.has(rawZone) ? rawZone : "inside_valley";
    const rawChannel = typeof body?.channel === "string" ? body.channel : "web";
    const channel = VALID_CHANNELS.has(rawChannel) ? rawChannel : "web";
    const rawCurrency = typeof body?.currency === "string" ? body.currency : "NPR";
    const currency = VALID_CURRENCIES.has(rawCurrency) ? rawCurrency : "NPR";
    upsertAbandonedDraft({
      draftId: rawDraftId,
      storeId,
      productId,
      productName: typeof body?.productName === "string" ? body.productName : "Product",
      selectedVariant: typeof body?.selectedVariant === "string" ? body.selectedVariant : void 0,
      qty: Number(body?.qty) || 1,
      total: Number(body?.total) || 0,
      currency,
      deliveryZone,
      customerName: typeof body?.customerName === "string" ? body.customerName : "",
      customerPhone,
      shippingAddress: typeof body?.shippingAddress === "string" ? body.shippingAddress : "",
      channel
    });
    res.json({ ok: true });
  });
  app.post("/api/checkout-drafts/complete", (req, res) => {
    const body = req.body;
    const storeId = typeof body?.storeId === "string" ? body.storeId.trim() : "";
    const rawDraftId = typeof body?.draftId === "string" ? body.draftId.trim() : "";
    if (!VALID_ID.test(storeId) || !isValidDraftId(rawDraftId)) {
      res.status(400).json({ ok: false, error: "Invalid draft reference." });
      return;
    }
    removeAbandonedDraft(storeId, rawDraftId);
    res.json({ ok: true });
  });
  app.get("/api/checkout-drafts", async (req, res) => {
    const access = await verifyStoreAccess2(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error, drafts: [] });
      return;
    }
    const drafts = listAbandonedDrafts(access.storeId);
    res.json({ ok: true, drafts });
  });
  app.post("/api/checkout-drafts/dismiss", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const rawDraftId = typeof body?.draftId === "string" ? body.draftId.trim() : "";
    if (!isValidDraftId(rawDraftId)) {
      res.status(400).json({ ok: false, error: "Invalid draftId." });
      return;
    }
    removeAbandonedDraft(access.storeId, rawDraftId);
    res.json({ ok: true });
  });
}

// server/routes/socialConnectRoutes.ts
import crypto5 from "crypto";
var UNIFIED_META_SCOPES = [
  "pages_show_list",
  "pages_messaging",
  "pages_manage_metadata",
  "pages_read_engagement",
  "pages_read_user_content",
  "pages_manage_engagement",
  "pages_manage_posts",
  "instagram_basic",
  "instagram_manage_messages",
  "instagram_manage_comments",
  "instagram_content_publish",
  "whatsapp_business_management",
  "whatsapp_business_messaging",
  "business_management"
];
var BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/"
};
var STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/auth/callback",
  maxAge: 10 * 60 * 1e3
};
var SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1e3;
function registerSocialConnectRoutes(app, deps) {
  const {
    verifyStoreAccess: verifyStoreAccess2,
    normalizeSecretEnv: normalizeSecretEnv2,
    subscribePageToMetaWebhooks: subscribePageToMetaWebhooks2,
    subscribeWabaToMetaWebhooks: subscribeWabaToMetaWebhooks2,
    recordStoreDiagnostic: recordStoreDiagnostic2,
    clearStoreDiagnostic: clearStoreDiagnostic2,
    getStoreDiagnostic: getStoreDiagnostic2
  } = deps;
  const getMetaCredentials = () => ({
    appId: normalizeSecretEnv2(process.env["META_APP_ID"], "META_APP_ID"),
    appSecret: normalizeSecretEnv2(process.env["META_APP_SECRET"], "META_APP_SECRET")
  });
  const buildUnifiedStatusPayload = (uid, storeId, role, req) => {
    const { appId, appSecret } = getMetaCredentials();
    const pageSessionCookie = req.cookies?.[SESSION_COOKIE_NAME];
    const cookiePageSession = getOAuthSession(pageSessionCookie);
    const pageSession = cookiePageSession && cookiePageSession.uid === uid && cookiePageSession.storeId === storeId ? cookiePageSession : getLatestOAuthSessionForUser(uid, storeId);
    const waSessionCookie = req.cookies?.[WA_SESSION_COOKIE_NAME];
    const cookieWaSession = getWaOAuthSession(waSessionCookie);
    const waSession = cookieWaSession && cookieWaSession.uid === uid && cookieWaSession.storeId === storeId ? cookieWaSession : getLatestWaOAuthSessionForUser(uid, storeId);
    const boundPages = getStoreConnectedPages(storeId);
    const boundWa = getStoreWhatsApp(storeId);
    const primaryPage = boundPages[0] ?? null;
    const igPages = boundPages.filter((p) => p.igUsername);
    return {
      configured: Boolean(appId && appSecret),
      sessionConnected: Boolean(pageSession || waSession),
      facebook: boundPages.length > 0 ? {
        connected: true,
        pageId: primaryPage?.pageId ?? "",
        pageName: boundPages.length === 1 ? primaryPage?.pageName ?? "" : `${boundPages.length} Pages active (${boundPages.map((p) => p.pageName).join(", ")})`,
        pageCount: boundPages.length,
        connectedPageIds: boundPages.map((p) => p.pageId),
        connectedPages: boundPages.map((p) => ({
          pageId: p.pageId,
          pageName: p.pageName,
          igUsername: p.igUsername
        }))
      } : null,
      instagram: igPages.length > 0 ? {
        connected: true,
        username: igPages.map((p) => p.igUsername).join(", "),
        linkedPageName: igPages.map((p) => p.pageName).join(", ")
      } : null,
      whatsapp: boundWa ? {
        connected: true,
        phoneNumberId: boundWa.phoneNumberId,
        wabaId: boundWa.wabaId,
        displayPhone: boundWa.displayPhone,
        verifiedName: boundWa.verifiedName
      } : null,
      availablePages: pageSession ? pageSession.pages.map((p) => ({
        pageId: p.pageId,
        pageName: p.pageName,
        igUsername: p.igUsername
      })) : [],
      connectedPageIds: boundPages.map((p) => p.pageId),
      availablePhones: waSession ? waSession.phones.map((ph) => ({
        phoneNumberId: ph.phoneNumberId,
        wabaId: ph.wabaId,
        displayPhone: ph.displayPhone,
        verifiedName: ph.verifiedName
      })) : [],
      // Compatibility with CatalogView & quick publish
      connectedStorePages: boundPages.map((p) => ({
        pageId: p.pageId,
        pageName: p.pageName,
        igUsername: p.igUsername
      })),
      connectedStorePage: primaryPage ? {
        pageId: primaryPage.pageId,
        pageName: primaryPage.pageName,
        igUsername: primaryPage.igUsername || igPages[0]?.igUsername || ""
      } : null,
      sealedMetaConnection: boundPages.length > 0 && role === "owner" ? sealConnectedMetaPages(boundPages) || null : null,
      sealedWaConnection: boundWa && role === "owner" ? sealConnectedWhatsApp(boundWa) || null : null,
      lastDiagnostic: getStoreDiagnostic2(storeId),
      tiktok: { connected: false, status: "coming_soon" }
    };
  };
  const completeUnifiedMetaExchange = async (params) => {
    const { code, uid, storeId } = params;
    const { appId, appSecret } = getMetaCredentials();
    if (!appId || !appSecret) {
      return {
        ok: false,
        status: 400,
        error: "Meta App credentials are not configured on the server yet."
      };
    }
    try {
      const tokenUrl = new URL(`${META_GRAPH_BASE_URL}/oauth/access_token`);
      tokenUrl.searchParams.set("client_id", appId);
      tokenUrl.searchParams.set("client_secret", appSecret);
      tokenUrl.searchParams.set("redirect_uri", getRedirectUri("/auth/callback"));
      tokenUrl.searchParams.set("code", code);
      const tokenRes = await fetch(tokenUrl.toString());
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.access_token) {
        const msg = tokenData.error?.message || "Could not complete Meta sign-in.";
        recordStoreDiagnostic2(storeId, "error", msg);
        return { ok: false, status: 400, error: msg };
      }
      let userAccessToken = tokenData.access_token;
      try {
        const longUrl = new URL(`${META_GRAPH_BASE_URL}/oauth/access_token`);
        longUrl.searchParams.set("grant_type", "fb_exchange_token");
        longUrl.searchParams.set("client_id", appId);
        longUrl.searchParams.set("client_secret", appSecret);
        longUrl.searchParams.set("fb_exchange_token", userAccessToken);
        const longRes = await fetch(longUrl.toString());
        if (longRes.ok) {
          const longData = await longRes.json();
          if (longData.access_token) {
            userAccessToken = longData.access_token;
          }
        }
      } catch {
      }
      const pageMap = /* @__PURE__ */ new Map();
      const ingestPage = (p) => {
        if (!p?.id || !p.access_token) return;
        const pageId = String(p.id).trim();
        const ig = p.instagram_business_account ?? p.connected_instagram_account;
        const next = {
          pageId,
          pageName: String(p.name || "Facebook Page").slice(0, 120),
          pageAccessToken: String(p.access_token),
          igAccountId: String(ig?.id || ""),
          igUsername: ig?.username ? `@${String(ig.username).slice(0, 75)}` : ""
        };
        const existing = pageMap.get(pageId);
        if (!existing || !existing.igAccountId && next.igAccountId) {
          pageMap.set(pageId, next);
        }
      };
      const accountsUrl = new URL(`${META_GRAPH_BASE_URL}/me/accounts`);
      accountsUrl.searchParams.set(
        "fields",
        "id,name,access_token,instagram_business_account{id,username},connected_instagram_account{id,username}"
      );
      accountsUrl.searchParams.set("limit", "100");
      accountsUrl.searchParams.set("access_token", userAccessToken);
      let nextAccountsUrl = accountsUrl.toString();
      let hops = 0;
      while (nextAccountsUrl && hops < 5) {
        hops += 1;
        const res = await fetch(nextAccountsUrl);
        const data = await res.json();
        if (!res.ok) break;
        for (const row of data.data ?? []) ingestPage(row);
        nextAccountsUrl = typeof data.paging?.next === "string" && data.paging.next.startsWith("https://graph.facebook.com/") ? data.paging.next : null;
      }
      const extraPageIds = /* @__PURE__ */ new Set();
      const extraWabaIds = /* @__PURE__ */ new Set();
      try {
        const dbgUrl = new URL(`${META_GRAPH_BASE_URL}/debug_token`);
        dbgUrl.searchParams.set("input_token", userAccessToken);
        dbgUrl.searchParams.set("access_token", `${appId}|${appSecret}`);
        const dbgRes = await fetch(dbgUrl.toString());
        if (dbgRes.ok) {
          const dbg = await dbgRes.json();
          for (const gs of dbg.data?.granular_scopes ?? []) {
            if (!Array.isArray(gs?.target_ids)) continue;
            if (gs.scope?.startsWith("pages_")) {
              for (const tid of gs.target_ids) {
                if (typeof tid === "string" && /^\d{4,40}$/.test(tid.trim())) {
                  if (!pageMap.has(tid.trim())) extraPageIds.add(tid.trim());
                }
              }
            } else if (gs.scope === "whatsapp_business_management") {
              for (const tid of gs.target_ids) {
                if (typeof tid === "string" && /^\d{4,40}$/.test(tid.trim())) {
                  extraWabaIds.add(tid.trim());
                }
              }
            }
          }
        }
      } catch {
      }
      for (const pageId of Array.from(extraPageIds).slice(0, 25)) {
        try {
          const pUrl = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(pageId)}`);
          pUrl.searchParams.set(
            "fields",
            "id,name,access_token,instagram_business_account{id,username},connected_instagram_account{id,username}"
          );
          pUrl.searchParams.set("access_token", userAccessToken);
          const pRes = await fetch(pUrl.toString());
          if (pRes.ok) {
            ingestPage(await pRes.json());
          }
        } catch {
        }
      }
      const phoneMap = /* @__PURE__ */ new Map();
      const ingestWaba = (waba) => {
        if (!waba?.id) return;
        for (const ph of waba.phone_numbers?.data ?? []) {
          if (!ph?.id) continue;
          const phoneNumberId = String(ph.id).trim();
          if (!phoneMap.has(phoneNumberId)) {
            phoneMap.set(phoneNumberId, {
              phoneNumberId,
              wabaId: String(waba.id).trim(),
              wabaName: String(waba.name || "").slice(0, 120),
              displayPhone: String(ph.display_phone_number || phoneNumberId).slice(0, 40),
              verifiedName: String(ph.verified_name || waba.name || "WhatsApp Business").slice(
                0,
                120
              ),
              accessToken: userAccessToken
            });
          }
        }
      };
      try {
        const bizUrl = new URL(`${META_GRAPH_BASE_URL}/me/businesses`);
        bizUrl.searchParams.set(
          "fields",
          "id,name,owned_pages{id,name,access_token,instagram_business_account{id,username},connected_instagram_account{id,username}},client_pages{id,name,access_token,instagram_business_account{id,username},connected_instagram_account{id,username}},owned_whatsapp_business_accounts{id,name,phone_numbers{id,display_phone_number,verified_name}},client_whatsapp_business_accounts{id,name,phone_numbers{id,display_phone_number,verified_name}}"
        );
        bizUrl.searchParams.set("limit", "25");
        bizUrl.searchParams.set("access_token", userAccessToken);
        const bizRes = await fetch(bizUrl.toString());
        if (bizRes.ok) {
          const bizData = await bizRes.json();
          for (const biz of bizData.data ?? []) {
            for (const p of biz.owned_pages?.data ?? []) ingestPage(p);
            for (const p of biz.client_pages?.data ?? []) ingestPage(p);
            for (const w of biz.owned_whatsapp_business_accounts?.data ?? []) ingestWaba(w);
            for (const w of biz.client_whatsapp_business_accounts?.data ?? []) ingestWaba(w);
          }
        }
      } catch {
      }
      for (const wabaId of Array.from(extraWabaIds).slice(0, 15)) {
        try {
          const wUrl = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(wabaId)}`);
          wUrl.searchParams.set("fields", "id,name,phone_numbers{id,display_phone_number,verified_name}");
          wUrl.searchParams.set("access_token", userAccessToken);
          const wRes = await fetch(wUrl.toString());
          if (wRes.ok) {
            ingestWaba(await wRes.json());
          }
        } catch {
        }
      }
      const pages = Array.from(pageMap.values());
      for (const page of pages) {
        if (page.igAccountId || !page.pageAccessToken) continue;
        try {
          const igCheckUrl = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(page.pageId)}`);
          igCheckUrl.searchParams.set(
            "fields",
            "instagram_business_account{id,username},connected_instagram_account{id,username}"
          );
          igCheckUrl.searchParams.set("access_token", page.pageAccessToken);
          const igRes = await fetch(igCheckUrl.toString());
          if (igRes.ok) {
            const igNode = await igRes.json();
            const ig = igNode.instagram_business_account ?? igNode.connected_instagram_account;
            if (ig?.id) {
              page.igAccountId = String(ig.id).trim();
              if (ig.username) {
                page.igUsername = `@${String(ig.username).replace(/^@/, "").slice(0, 75)}`;
              }
            }
          }
        } catch {
        }
      }
      const phones = Array.from(phoneMap.values());
      const pageSessionId = crypto5.randomBytes(32).toString("hex");
      saveOAuthSession(pageSessionId, { uid, storeId, userAccessToken, pages });
      const waSessionId = crypto5.randomBytes(32).toString("hex");
      saveWaOAuthSession(waSessionId, { uid, storeId, userAccessToken, phones });
      let connectedStorePage = null;
      let sealedMetaConnection = null;
      if (pages.length > 0) {
        bindStoreConnectedPages(storeId, pages);
        for (const p of pages) {
          await subscribePageToMetaWebhooks2(p.pageAccessToken).catch(() => void 0);
        }
        const firstIgPage = pages.find((p) => p.igUsername);
        connectedStorePage = {
          pageId: pages[0].pageId,
          pageName: pages[0].pageName,
          igUsername: pages[0].igUsername || firstIgPage?.igUsername || ""
        };
        sealedMetaConnection = sealConnectedMetaPages(pages) || null;
      }
      let connectedWa = null;
      let sealedWaConnection = null;
      if (phones.length === 1) {
        bindStoreWhatsApp(storeId, phones[0]);
        if (phones[0].wabaId) {
          await subscribeWabaToMetaWebhooks2(phones[0].wabaId, phones[0].accessToken).catch(
            () => void 0
          );
        }
        connectedWa = {
          phoneNumberId: phones[0].phoneNumberId,
          wabaId: phones[0].wabaId,
          displayPhone: phones[0].displayPhone,
          verifiedName: phones[0].verifiedName
        };
        sealedWaConnection = sealConnectedWhatsApp(phones[0]) || null;
      }
      recordStoreDiagnostic2(
        storeId,
        "ok",
        `Meta connected: ${pages.length} Page${pages.length === 1 ? "" : "s"}, ${phones.length} WhatsApp number${phones.length === 1 ? "" : "s"}.`
      );
      return {
        ok: true,
        pageSessionId,
        waSessionId,
        availablePages: pages.map((p) => ({
          pageId: p.pageId,
          pageName: p.pageName,
          igUsername: p.igUsername
        })),
        connectedPageIds: pages.map((p) => p.pageId),
        availablePhones: phones.map((ph) => ({
          phoneNumberId: ph.phoneNumberId,
          wabaId: ph.wabaId,
          displayPhone: ph.displayPhone,
          verifiedName: ph.verifiedName
        })),
        connectedStorePage,
        connectedWa,
        sealedMetaConnection,
        sealedWaConnection
      };
    } catch {
      recordStoreDiagnostic2(storeId, "error", "Could not complete Meta connection.");
      return {
        ok: false,
        status: 500,
        error: "Could not complete Meta connection."
      };
    }
  };
  app.get("/api/social-connect/meta/status", async (req, res) => {
    const access = await verifyStoreAccess2(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    res.json(buildUnifiedStatusPayload(access.uid, access.storeId, access.role, req));
  });
  app.get("/api/social-connect/meta/start", async (req, res) => {
    const access = await verifyStoreAccess2(req, req.query.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { appId, appSecret } = getMetaCredentials();
    if (!appId || !appSecret) {
      res.status(400).json({
        error: "Add META_APP_ID and META_APP_SECRET in your environment settings to enable 1-click connect."
      });
      return;
    }
    const { state, nonce, exchangeSecret } = createOAuthState(access.uid, access.storeId, "meta");
    res.cookie(STATE_COOKIE_NAME, nonce, STATE_COOKIE_OPTIONS);
    const authUrl = new URL("https://www.facebook.com/v21.0/dialog/oauth");
    authUrl.searchParams.set("client_id", appId);
    authUrl.searchParams.set("redirect_uri", getRedirectUri("/auth/callback"));
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("display", "popup");
    authUrl.searchParams.set("scope", UNIFIED_META_SCOPES.join(","));
    if (req.query.manage === "true") {
      authUrl.searchParams.set("auth_type", "rerequest");
    }
    res.json({ url: authUrl.toString(), state, exchangeSecret });
  });
  const handleCallback = async (req, res) => {
    const code = typeof req.query.code === "string" ? req.query.code : void 0;
    const state = typeof req.query.state === "string" ? req.query.state : void 0;
    const oauthErr = typeof req.query.error_description === "string" ? req.query.error_description : typeof req.query.error === "string" ? req.query.error : void 0;
    const cookieNonce = req.cookies?.[STATE_COOKIE_NAME];
    res.clearCookie(STATE_COOKIE_NAME, { ...STATE_COOKIE_OPTIONS, maxAge: 0 });
    if (!cookieNonce) {
      const peek = peekOAuthState(state);
      if (!peek.valid || !peek.uid || !peek.storeId || !state) {
        res.status(400).send(
          renderOAuthCallbackHtml(
            false,
            oauthErr || "Your Meta sign-in session expired. Please try again.",
            "meta"
          )
        );
        return;
      }
      if (oauthErr || !code) {
        savePendingOAuthCallback(state, {
          uid: peek.uid,
          storeId: peek.storeId,
          flow: "meta",
          error: oauthErr || "Meta sign-in was cancelled."
        });
        res.status(400).send(renderOAuthCallbackHtml(false, oauthErr || "Meta sign-in was cancelled.", "meta"));
        return;
      }
      savePendingOAuthCallback(state, {
        uid: peek.uid,
        storeId: peek.storeId,
        flow: "meta",
        code
      });
      res.send(renderOAuthExchangeHtml(code, state, "meta"));
      return;
    }
    const stateCheck = consumeOAuthState(state, cookieNonce);
    if (!stateCheck.valid || !stateCheck.uid || !stateCheck.storeId) {
      res.status(400).send(
        renderOAuthCallbackHtml(
          false,
          "Your Meta sign-in session expired. Please try again.",
          "meta"
        )
      );
      return;
    }
    if (oauthErr || !code) {
      if (state) {
        savePendingOAuthCallback(state, {
          uid: stateCheck.uid,
          storeId: stateCheck.storeId,
          flow: "meta",
          exchangeSecretHash: stateCheck.exchangeSecretHash,
          error: oauthErr || "Meta sign-in was cancelled."
        });
      }
      res.status(400).send(renderOAuthCallbackHtml(false, oauthErr || "Meta sign-in was cancelled.", "meta"));
      return;
    }
    if (state) {
      savePendingOAuthCallback(state, {
        uid: stateCheck.uid,
        storeId: stateCheck.storeId,
        flow: "meta",
        exchangeSecretHash: stateCheck.exchangeSecretHash,
        inProgress: true
      });
    }
    const result = await completeUnifiedMetaExchange({
      code,
      uid: stateCheck.uid,
      storeId: stateCheck.storeId
    });
    if (!result.ok) {
      if (state) {
        savePendingOAuthCallback(state, {
          uid: stateCheck.uid,
          storeId: stateCheck.storeId,
          flow: "meta",
          exchangeSecretHash: stateCheck.exchangeSecretHash,
          error: result.error
        });
      }
      res.status(result.status).send(renderOAuthCallbackHtml(false, result.error, "meta"));
      return;
    }
    if (state) {
      savePendingOAuthCallback(state, {
        uid: stateCheck.uid,
        storeId: stateCheck.storeId,
        flow: "meta",
        exchangeSecretHash: stateCheck.exchangeSecretHash,
        inProgress: false,
        completed: true
      });
    }
    res.cookie(SESSION_COOKIE_NAME, result.pageSessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: SESSION_MAX_AGE_MS
    });
    res.cookie(WA_SESSION_COOKIE_NAME, result.waSessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: SESSION_MAX_AGE_MS
    });
    res.send(renderOAuthCallbackHtml(true, void 0, "meta"));
  };
  app.get("/auth/callback", handleCallback);
  app.get("/auth/callback/", handleCallback);
  app.post("/api/social-connect/meta/complete", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const directCode = typeof body?.code === "string" ? body.code.trim() : void 0;
    const state = typeof body?.state === "string" ? body.state.trim() : "";
    const exchangeSecret = typeof body?.exchangeSecret === "string" ? body.exchangeSecret.trim() : "";
    if (!state) {
      res.status(400).json({ error: "Missing OAuth state." });
      return;
    }
    const check = pollOrConsumeOAuthExchange(
      state,
      access.uid,
      access.storeId,
      exchangeSecret,
      directCode
    );
    if (check.status === "pending") {
      res.json({ ok: false, pending: true });
      return;
    }
    if (check.status === "already_completed") {
      res.json({ ok: true, alreadyCompleted: true });
      return;
    }
    if (check.status === "error") {
      res.status(400).json({ error: check.error });
      return;
    }
    if (check.status === "invalid") {
      res.status(400).json({ error: "Invalid or expired sign-in session." });
      return;
    }
    const result = await completeUnifiedMetaExchange({
      code: check.code,
      uid: access.uid,
      storeId: access.storeId
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.cookie(SESSION_COOKIE_NAME, result.pageSessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: SESSION_MAX_AGE_MS
    });
    res.cookie(WA_SESSION_COOKIE_NAME, result.waSessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: SESSION_MAX_AGE_MS
    });
    res.json({
      ok: true,
      availablePages: result.availablePages,
      connectedPageIds: result.connectedPageIds,
      availablePhones: result.availablePhones,
      connectedStorePage: result.connectedStorePage,
      connectedWa: result.connectedWa,
      sealedMetaConnection: result.sealedMetaConnection,
      sealedWaConnection: result.sealedWaConnection
    });
  });
  app.post("/api/social-connect/meta/select-pages", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, req.get("host"))) {
      res.status(403).json({ error: "Invalid request origin." });
      return;
    }
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    if (!Array.isArray(body?.pageIds)) {
      res.status(400).json({ error: "pageIds must be an array of Page IDs." });
      return;
    }
    const sessionId = req.cookies?.[SESSION_COOKIE_NAME];
    const cookieSession = getOAuthSession(sessionId);
    const session = cookieSession && cookieSession.uid === access.uid && cookieSession.storeId === access.storeId ? cookieSession : getLatestOAuthSessionForUser(access.uid, access.storeId);
    if (!session) {
      res.status(401).json({ error: "Sign in with Meta first." });
      return;
    }
    const targetIds = new Set(body.pageIds.map((id) => String(id).trim()).filter(Boolean));
    const selectedPages = session.pages.filter((p) => targetIds.has(p.pageId));
    bindStoreConnectedPages(access.storeId, selectedPages);
    for (const page of selectedPages) {
      await subscribePageToMetaWebhooks2(page.pageAccessToken).catch(() => void 0);
    }
    const sealed = selectedPages.length > 0 ? sealConnectedMetaPages(selectedPages) || null : null;
    recordStoreDiagnostic2(
      access.storeId,
      "ok",
      selectedPages.length > 0 ? `Connected ${selectedPages.length} Facebook Page${selectedPages.length === 1 ? "" : "s"} (${selectedPages.map((p) => p.pageName).join(", ")}).` : "All Facebook Pages unselected."
    );
    res.json({
      ok: true,
      connectedPageIds: selectedPages.map((p) => p.pageId),
      connectedPages: selectedPages.map((p) => ({
        pageId: p.pageId,
        pageName: p.pageName,
        igUsername: p.igUsername
      })),
      sealedConnection: sealed
    });
  });
  app.post("/api/social-connect/meta/select-page", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, req.get("host"))) {
      res.status(403).json({ error: "Invalid request origin." });
      return;
    }
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    if (typeof body?.pageId !== "string" || !body.pageId.trim()) {
      res.status(400).json({ error: "pageId is required." });
      return;
    }
    const sessionId = req.cookies?.[SESSION_COOKIE_NAME];
    const cookieSession = getOAuthSession(sessionId);
    const session = cookieSession && cookieSession.uid === access.uid && cookieSession.storeId === access.storeId ? cookieSession : getLatestOAuthSessionForUser(access.uid, access.storeId);
    if (!session) {
      res.status(401).json({ error: "Sign in with Meta first." });
      return;
    }
    const page = session.pages.find((p) => p.pageId === body.pageId);
    if (!page) {
      res.status(404).json({ error: "Selected Page was not found in your Meta session." });
      return;
    }
    bindStoreConnectedPage(access.storeId, page);
    const sub = await subscribePageToMetaWebhooks2(page.pageAccessToken).catch(() => ({
      ok: false,
      error: "Webhook subscription failed."
    }));
    recordStoreDiagnostic2(
      access.storeId,
      "ok",
      `Connected ${page.pageName}${page.igUsername ? ` & ${page.igUsername}` : ""}.`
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
        igUsername: p.igUsername
      })),
      sealedConnection: sealConnectedMetaPages(allBoundPages) || sealConnectedMetaPage(page) || null,
      autoSubscribed: sub.ok
    });
  });
  app.post("/api/social-connect/meta/select-whatsapp", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, req.get("host"))) {
      res.status(403).json({ error: "Invalid request origin." });
      return;
    }
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    if (typeof body?.phoneNumberId !== "string" || !body.phoneNumberId.trim()) {
      res.status(400).json({ error: "phoneNumberId is required." });
      return;
    }
    const waSessionId = req.cookies?.[WA_SESSION_COOKIE_NAME];
    const cookieWa = getWaOAuthSession(waSessionId);
    const waSession = cookieWa && cookieWa.uid === access.uid && cookieWa.storeId === access.storeId ? cookieWa : getLatestWaOAuthSessionForUser(access.uid, access.storeId);
    if (!waSession) {
      res.status(401).json({ error: "Sign in with Meta first." });
      return;
    }
    const phone = waSession.phones.find((p) => p.phoneNumberId === body.phoneNumberId);
    if (!phone) {
      res.status(404).json({ error: "Selected WhatsApp number was not found in your Meta session." });
      return;
    }
    bindStoreWhatsApp(access.storeId, phone);
    if (phone.wabaId) {
      await subscribeWabaToMetaWebhooks2(phone.wabaId, phone.accessToken).catch(() => void 0);
    }
    res.json({
      ok: true,
      phoneNumberId: phone.phoneNumberId,
      wabaId: phone.wabaId,
      displayPhone: phone.displayPhone,
      verifiedName: phone.verifiedName,
      sealedConnection: sealConnectedWhatsApp(phone) || null
    });
  });
  app.post("/api/social-connect/meta/hydrate", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const latestDiag = getStoreDiagnostic2(access.storeId);
    if (latestDiag?.status === "disconnected") {
      res.status(409).json({
        ok: false,
        resetRequired: true,
        error: "Meta connection was reset. Click Connect Meta Apps to sign in again."
      });
      return;
    }
    if (typeof body?.sealedToken !== "string" || !body.sealedToken.trim()) {
      res.status(400).json({ error: "Missing sealedToken." });
      return;
    }
    if (body.kind === "whatsapp") {
      const restored = unsealConnectedWhatsApp(body.sealedToken.trim());
      if (!restored) {
        res.status(400).json({
          ok: false,
          keyMismatch: true,
          error: "Saved WhatsApp session could not be restored. Reconnect in Meta Apps."
        });
        return;
      }
      bindStoreWhatsApp(access.storeId, restored);
      res.json({
        ok: true,
        phoneNumberId: restored.phoneNumberId,
        displayPhone: restored.displayPhone
      });
      return;
    }
    const restoredPages = unsealConnectedMetaPages(body.sealedToken.trim());
    if (restoredPages.length === 0) {
      res.status(400).json({
        ok: false,
        keyMismatch: true,
        error: "Saved Meta session could not be restored. Reconnect in Meta Apps."
      });
      return;
    }
    bindStoreConnectedPages(access.storeId, restoredPages);
    void Promise.all(
      restoredPages.map((p) => subscribePageToMetaWebhooks2(p.pageAccessToken).catch(() => void 0))
    );
    res.json({
      ok: true,
      connectedPageIds: restoredPages.map((p) => p.pageId),
      pageId: restoredPages[0].pageId,
      pageName: restoredPages[0].pageName,
      igUsername: restoredPages[0].igUsername
    });
  });
  app.post("/api/social-connect/meta/disconnect", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, req.get("host"))) {
      res.status(403).json({ error: "Invalid request origin." });
      return;
    }
    const body = req.body;
    const access = await verifyStoreAccess2(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const scope = body?.scope === "page" || body?.scope === "whatsapp" ? body.scope : "all";
    if (scope === "page" || scope === "all") {
      unbindStoreConnectedPage(access.storeId);
      deleteOAuthSessionsForUser(access.uid, access.storeId);
      res.clearCookie(SESSION_COOKIE_NAME, { ...BASE_COOKIE_OPTIONS, maxAge: 0 });
    }
    if (scope === "whatsapp" || scope === "all") {
      unbindStoreWhatsApp(access.storeId);
      deleteWaOAuthSessionsForUser(access.uid, access.storeId);
      res.clearCookie(WA_SESSION_COOKIE_NAME, { ...BASE_COOKIE_OPTIONS, maxAge: 0 });
    }
    if (scope === "all") {
      clearStoreDiagnostic2(access.storeId);
      recordStoreDiagnostic2(access.storeId, "disconnected", "Meta apps disconnected by owner.");
    }
    res.json({ ok: true, scope });
  });
}

// src/utils/shippingThreshold.ts
function normalizeFreeShippingThreshold(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(1e6, Math.round(num * 100) / 100);
}
function computeEffectiveShippingFee(input) {
  const insideFee = Math.max(0, Number(input.insideFee) || 0);
  const outsideFee = Math.max(0, Number(input.outsideFee) || 0);
  const subtotal = Math.max(0, Number(input.subtotal) || 0);
  const threshold = normalizeFreeShippingThreshold(input.freeShippingThreshold);
  const baseFee = input.deliveryZone === "pickup" ? 0 : input.deliveryZone === "outside_valley" ? outsideFee : insideFee;
  if (input.deliveryZone === "pickup") {
    return {
      baseFee: 0,
      effectiveFee: 0,
      freeByThreshold: false,
      threshold,
      remainingForFree: 0,
      progressPct: 100
    };
  }
  const freeByThreshold = threshold > 0 && baseFee > 0 && subtotal >= threshold;
  const remainingForFree = threshold > 0 ? Math.max(0, threshold - subtotal) : 0;
  const progressPct = threshold > 0 ? Math.max(0, Math.min(100, Math.round(subtotal / threshold * 100))) : 0;
  return {
    baseFee,
    effectiveFee: freeByThreshold ? 0 : baseFee,
    freeByThreshold,
    threshold,
    remainingForFree,
    progressPct
  };
}

// server/utils/instagramComments.ts
function cleanIgUsername(raw) {
  return (raw || "").replace(/^@/, "").trim();
}
function isSelfInstagramComment(params) {
  const fromId = (params.fromId || "").trim();
  const igAccountId = (params.igAccountId || "").trim();
  if (fromId && igAccountId && fromId === igAccountId) {
    return true;
  }
  const uname = cleanIgUsername(params.username).toLowerCase();
  const ownerUname = cleanIgUsername(params.igUsername).toLowerCase();
  if (uname && ownerUname && uname === ownerUname) {
    return true;
  }
  return false;
}
function buildInstagramCommentIdentity(params) {
  const cleanId = params.commentId.trim();
  const cleanFromId = (params.fromId || "").trim();
  const uname = cleanIgUsername(params.username);
  const senderId = cleanFromId || (uname ? `ig_${uname}` : cleanId);
  const senderName = uname ? `@${uname.slice(0, 75)}` : `Instagram Shopper (${senderId.slice(-4)})`;
  return { senderId, senderName };
}
function flattenIgMediaComments(mediaItems) {
  const seen = /* @__PURE__ */ new Set();
  const flat = [];
  for (const media of mediaItems) {
    const mediaId = (media.id || "").trim();
    const mediaCaption = (media.caption || "").trim().slice(0, 600);
    for (const c of media.comments?.data ?? []) {
      const cId = (c.id || "").trim();
      if (cId && !seen.has(cId)) {
        seen.add(cId);
        flat.push({ comment: c, mediaId, mediaCaption });
      }
      const nested = [...c.replies?.data ?? [], ...c.comments?.data ?? []];
      for (const reply of nested) {
        const rId = (reply.id || "").trim();
        if (rId && !seen.has(rId)) {
          seen.add(rId);
          flat.push({ comment: reply, mediaId, mediaCaption });
        }
      }
    }
  }
  return flat;
}
function shouldFetchDirectIgComments(media, opts) {
  if (!media.id) return false;
  const inlineCount = media.comments?.data?.length ?? 0;
  if (inlineCount === 0) {
    return media.comments_count === void 0 || media.comments_count > 0;
  }
  if (typeof media.comments_count === "number" && media.comments_count > inlineCount) {
    return true;
  }
  if (opts.strippedRepliesField && inlineCount > 0) {
    return true;
  }
  if (opts.strippedFromField && inlineCount > 0) {
    return true;
  }
  return false;
}
async function fetchInstagramAccountComments(params) {
  const fetchImpl = params.fetchFn ?? fetch;
  const baseUrl = params.graphBaseUrl.replace(/\/+$/, "");
  const fetchMediaAttempt = async (fields) => {
    const all = [];
    let nextUrl = (() => {
      const u = new URL(`${baseUrl}/${encodeURIComponent(params.igAccountId)}/media`);
      u.searchParams.set("fields", fields);
      u.searchParams.set("limit", "25");
      u.searchParams.set("access_token", params.pageToken);
      return u.toString();
    })();
    let pageCount = 0;
    while (nextUrl && pageCount < 2) {
      pageCount += 1;
      const resp = await fetchImpl(nextUrl);
      const json = await resp.json();
      if (!resp.ok || json.error) {
        if (all.length > 0) break;
        return { ok: false, data: [], error: json.error?.message };
      }
      if (Array.isArray(json.data)) {
        all.push(...json.data);
      }
      nextUrl = typeof json.paging?.next === "string" && json.paging.next ? json.paging.next : null;
    }
    return { ok: true, data: all, error: void 0 };
  };
  let strippedFromField = false;
  let strippedRepliesField = false;
  let mediaAttempt = await fetchMediaAttempt(
    "id,caption,media_type,media_product_type,comments_count,timestamp,comments.limit(50){id,text,username,timestamp,from{id,username},replies.limit(20){id,text,username,timestamp,from{id,username}}}"
  );
  if (!mediaAttempt.ok) {
    strippedFromField = true;
    mediaAttempt = await fetchMediaAttempt(
      "id,caption,media_type,comments_count,timestamp,comments.limit(50){id,text,username,timestamp,replies.limit(20){id,text,username,timestamp}}"
    );
  }
  if (!mediaAttempt.ok) {
    strippedRepliesField = true;
    mediaAttempt = await fetchMediaAttempt(
      "id,caption,comments_count,timestamp,comments.limit(50){id,text,username,timestamp}"
    );
  }
  if (!mediaAttempt.ok) {
    mediaAttempt = await fetchMediaAttempt(
      "id,caption,timestamp,comments.limit(30){id,text,username,timestamp}"
    );
  }
  if (!mediaAttempt.ok) {
    return {
      ok: false,
      error: mediaAttempt.error || "Could not read Instagram comments (reconnect Meta to grant instagram_manage_comments).",
      mediaItems: [],
      flatComments: [],
      enrichedRepliesCount: 0
    };
  }
  const mediaItems = mediaAttempt.data;
  const mediaNeedingDirect = mediaItems.filter((m) => shouldFetchDirectIgComments(m, { strippedFromField, strippedRepliesField })).slice(0, 15);
  if (mediaNeedingDirect.length > 0) {
    await Promise.all(
      mediaNeedingDirect.map(async (m) => {
        if (!m.id) return;
        const tryDirect = async (fields) => {
          const collected = [];
          let nextUrl = (() => {
            const dUrl = new URL(`${baseUrl}/${encodeURIComponent(m.id)}/comments`);
            dUrl.searchParams.set("fields", fields);
            dUrl.searchParams.set("limit", "50");
            dUrl.searchParams.set("access_token", params.pageToken);
            return dUrl.toString();
          })();
          let pageCount = 0;
          while (nextUrl && pageCount < 2) {
            pageCount += 1;
            const dRes = await fetchImpl(nextUrl);
            const dJson = await dRes.json();
            if (!dRes.ok || dJson.error || !Array.isArray(dJson.data)) {
              if (collected.length > 0) return collected;
              return null;
            }
            collected.push(...dJson.data);
            nextUrl = typeof dJson.paging?.next === "string" && dJson.paging.next ? dJson.paging.next : null;
          }
          return collected;
        };
        try {
          const direct = await tryDirect(
            "id,text,username,timestamp,from{id,username},replies.limit(20){id,text,username,timestamp,from{id,username}}"
          ) ?? await tryDirect(
            "id,text,username,timestamp,replies.limit(20){id,text,username,timestamp}"
          ) ?? await tryDirect("id,text,username,timestamp");
          if (direct && direct.length > 0) {
            const byId = /* @__PURE__ */ new Map();
            for (const existing of m.comments?.data ?? []) {
              if (existing.id) byId.set(existing.id, existing);
            }
            for (const fresh of direct) {
              if (fresh.id) byId.set(fresh.id, fresh);
            }
            m.comments = { data: Array.from(byId.values()) };
          }
        } catch {
        }
      })
    );
  }
  let enrichedRepliesCount = 0;
  if (strippedRepliesField) {
    const parentsNeedingReplies = [];
    for (const m of mediaItems) {
      for (const c of m.comments?.data ?? []) {
        if (c.id && !c.replies?.data?.length) {
          parentsNeedingReplies.push(c);
        }
        if (parentsNeedingReplies.length >= 12) break;
      }
      if (parentsNeedingReplies.length >= 12) break;
    }
    if (parentsNeedingReplies.length > 0) {
      await Promise.all(
        parentsNeedingReplies.map(async (c) => {
          if (!c.id) return;
          try {
            const rUrl = new URL(`${baseUrl}/${encodeURIComponent(c.id)}/replies`);
            rUrl.searchParams.set("fields", "id,text,username,timestamp");
            rUrl.searchParams.set("limit", "20");
            rUrl.searchParams.set("access_token", params.pageToken);
            const rRes = await fetchImpl(rUrl.toString());
            if (!rRes.ok) return;
            const rJson = await rRes.json();
            if (!rJson.error && Array.isArray(rJson.data) && rJson.data.length > 0) {
              c.replies = { data: rJson.data };
              enrichedRepliesCount += rJson.data.length;
            }
          } catch {
          }
        })
      );
    }
  }
  return {
    ok: true,
    mediaItems,
    flatComments: flattenIgMediaComments(mediaItems),
    enrichedRepliesCount
  };
}

// server/utils/metaMessages.ts
function extractMetaDmText(msg) {
  const plain = (msg.message || "").trim();
  if (plain) return plain.slice(0, 1800);
  if (msg.sticker) return "[Sent sticker]";
  const atts = msg.attachments?.data ?? [];
  if (atts.length > 0) {
    const first = atts[0];
    const mime = (first.mime_type || "").toLowerCase();
    if (first.image_data?.url || mime.startsWith("image/")) return "[Sent image attachment]";
    if (first.video_data?.url || mime.startsWith("video/")) return "[Sent video attachment]";
    if (mime.startsWith("audio/")) return "[Sent audio attachment]";
    return first.name ? `[Sent attachment: ${first.name.slice(0, 60)}]` : "[Sent attachment]";
  }
  if (msg.story) return "[Replied to your Instagram story]";
  return "";
}
function isSelfMetaDmSender(params) {
  const sid = (params.senderId || "").trim();
  if (sid) {
    if (params.pageId && sid === params.pageId) return true;
    if (params.igAccountId && sid === params.igAccountId) return true;
  }
  const sUser = cleanIgUsername(params.senderUsername).toLowerCase();
  const ownIg = cleanIgUsername(params.igUsername).toLowerCase();
  if (sUser && ownIg && sUser === ownIg) return true;
  return false;
}
function extractMetaDmCustomer(params) {
  const { msg, participants, channel, pageId, igAccountId, igUsername } = params;
  const fromId = (msg.from?.id || "").trim();
  const fromUsername = cleanIgUsername(msg.from?.username);
  if (isSelfMetaDmSender({
    senderId: fromId,
    senderUsername: fromUsername,
    pageId,
    igAccountId,
    igUsername
  })) {
    return null;
  }
  const customerParticipant = participants.find(
    (p) => !isSelfMetaDmSender({
      senderId: p.id,
      senderUsername: p.username,
      pageId,
      igAccountId,
      igUsername
    })
  ) ?? null;
  const senderId = fromId || (customerParticipant?.id || "").trim();
  if (!senderId) {
    return null;
  }
  const rawName = (msg.from?.name || customerParticipant?.name || "").trim();
  const rawUname = fromUsername || cleanIgUsername(customerParticipant?.username);
  const senderName = rawName || (rawUname ? `@${rawUname.slice(0, 75)}` : "") || (channel === "instagram" ? `Instagram Shopper (${senderId.slice(-4)})` : `Facebook Shopper (${senderId.slice(-4)})`);
  return {
    senderId,
    senderName: senderName.slice(0, 90)
  };
}
async function fetchMetaConversationsMessages(params) {
  const fetchImpl = params.fetchFn ?? fetch;
  const baseUrl = params.graphBaseUrl.replace(/\/+$/, "");
  const channel = params.platform === "instagram" ? "instagram" : "facebook";
  const maxAgeDays = params.maxAgeDays ?? 30;
  const cutoffMs = (params.nowMs ?? Date.now()) - maxAgeDays * 24 * 60 * 60 * 1e3;
  const fieldCandidates = params.platform === "instagram" ? [
    "id,updated_time,participants{id,name,username},messages.limit(10){id,message,from{id,name,username},created_time,attachments{mime_type,name},story}",
    "id,updated_time,participants{id,username},messages.limit(10){id,message,from{id,username},created_time}",
    "id,updated_time,messages.limit(10){id,message,from,created_time}"
  ] : [
    "id,updated_time,participants{id,name},messages.limit(10){id,message,from{id,name},created_time,attachments{mime_type,name},sticker}",
    "id,updated_time,participants{id,name},messages.limit(10){id,message,from{id,name},created_time}",
    "id,updated_time,participants,messages.limit(10){id,message,from,created_time}"
  ];
  let convList = [];
  let succeeded = false;
  let lastError;
  for (const fields of fieldCandidates) {
    try {
      const url = new URL(`${baseUrl}/${encodeURIComponent(params.pageId)}/conversations`);
      url.searchParams.set("platform", params.platform);
      url.searchParams.set("fields", fields);
      url.searchParams.set("limit", "20");
      url.searchParams.set("access_token", params.pageToken);
      const resp = await fetchImpl(url.toString());
      const json = await resp.json();
      if (resp.ok && !json.error) {
        convList = Array.isArray(json.data) ? json.data : [];
        succeeded = true;
        break;
      }
      lastError = json.error?.message || `HTTP ${resp.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : "Network error reading conversations";
    }
  }
  if (!succeeded) {
    return {
      ok: false,
      error: lastError,
      conversationsChecked: 0,
      messagesChecked: 0,
      items: []
    };
  }
  const items = [];
  const seenIds = /* @__PURE__ */ new Set();
  let conversationsChecked = 0;
  let messagesChecked = 0;
  for (const conv of convList) {
    if (conv.updated_time) {
      const updatedMs = Date.parse(conv.updated_time);
      if (Number.isFinite(updatedMs) && updatedMs < cutoffMs) {
        continue;
      }
    }
    conversationsChecked += 1;
    const participants = conv.participants?.data ?? [];
    const rawMessages = [...conv.messages?.data ?? []].reverse();
    for (const msg of rawMessages) {
      const msgId = (msg.id || "").trim();
      if (!msgId || seenIds.has(msgId)) continue;
      seenIds.add(msgId);
      messagesChecked += 1;
      const text = extractMetaDmText(msg);
      if (!text) continue;
      const customer = extractMetaDmCustomer({
        msg,
        participants,
        channel,
        pageId: params.pageId,
        igAccountId: params.igAccountId,
        igUsername: params.igUsername
      });
      if (!customer) continue;
      items.push({
        id: msgId,
        channel,
        senderId: customer.senderId,
        senderName: customer.senderName,
        text,
        receivedAt: msg.created_time || conv.updated_time || (/* @__PURE__ */ new Date()).toISOString(),
        conversationId: (conv.id || "").trim()
      });
    }
  }
  return {
    ok: true,
    conversationsChecked,
    messagesChecked,
    items
  };
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path4.dirname(__filename);
var PORT = Number(process.env.PORT) || 3e3;
var isProduction = process.env.NODE_ENV === "production";
var firebaseProjectId = "";
var firebaseDatabaseId = "(default)";
var firebaseWebApiKey = "";
try {
  const configPath = path4.resolve(process.cwd(), "firebase-applet-config.json");
  if (fs4.existsSync(configPath)) {
    const parsed = JSON.parse(fs4.readFileSync(configPath, "utf8"));
    firebaseProjectId = parsed.projectId ?? "";
    firebaseDatabaseId = parsed.firestoreDatabaseId || "(default)";
    firebaseWebApiKey = parsed.apiKey ?? "";
  }
} catch (err) {
  console.error("Failed to read firebase-applet-config.json:", err);
}
var adminApp = firebaseProjectId ? getApps().length ? getApp() : initializeApp({ projectId: firebaseProjectId }) : null;
var ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build"
    }
  }
});
var BASE_COOKIE_OPTIONS2 = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/"
};
var recentWebhookEventsByStore = /* @__PURE__ */ new Map();
var pendingWebhookEventsByStore = /* @__PURE__ */ new Map();
var lastDiagnosticByStore = /* @__PURE__ */ new Map();
var processedEventIds = /* @__PURE__ */ new Set();
var processedEventTimestamps = /* @__PURE__ */ new Map();
var EVENT_DEDUP_TTL_MS = 24 * 60 * 60 * 1e3;
var EVENT_DEDUP_MAX_SIZE = 5e3;
var webhookQueueStats = {
  receivedBatches: 0,
  processedEvents: 0,
  duplicateEventsSkipped: 0,
  asyncErrorCount: 0,
  inFlightBatches: 0,
  lastEventAt: null,
  lastAsyncErrorAt: null,
  lastAsyncErrorSummary: null
};
function markWebhookEventSeen(dedupKey) {
  const now = Date.now();
  const prev = processedEventTimestamps.get(dedupKey);
  if (typeof prev === "number" && now - prev < EVENT_DEDUP_TTL_MS) {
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
var ackedSyncCommentIds = /* @__PURE__ */ new Set();
var metaPostCaptionCache = /* @__PURE__ */ new Map();
var staffMembershipCache = /* @__PURE__ */ new Map();
var aiRateWindowByStore = /* @__PURE__ */ new Map();
var tempSocialMediaStore = /* @__PURE__ */ new Map();
var globalVerifyDiagnostic = null;
function rememberMetaPostCaption(postId, caption) {
  const cleanId = (postId ?? "").trim();
  const cleanCap = (caption ?? "").trim().slice(0, 600);
  if (!cleanId || !cleanCap) return;
  if (metaPostCaptionCache.size >= 1e3) {
    const oldest = metaPostCaptionCache.keys().next().value;
    if (oldest) metaPostCaptionCache.delete(oldest);
  }
  metaPostCaptionCache.set(cleanId, {
    caption: cleanCap,
    expiresAt: Date.now() + 6 * 60 * 60 * 1e3
  });
}
async function resolveMetaPostCaption(postId, pageToken) {
  const cleanId = (postId ?? "").trim();
  if (!cleanId) return "";
  const cached = metaPostCaptionCache.get(cleanId);
  if (cached) {
    if (cached.expiresAt > Date.now()) return cached.caption;
    metaPostCaptionCache.delete(cleanId);
  }
  if (!pageToken || !/^[a-zA-Z0-9_-]+$/.test(cleanId)) return "";
  try {
    const url = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(cleanId)}`);
    url.searchParams.set("fields", "message,caption,description");
    url.searchParams.set("access_token", pageToken);
    const resp = await fetch(url.toString());
    if (!resp.ok) return "";
    const json = await resp.json();
    const caption = (json.message || json.caption || json.description || "").trim().slice(0, 600);
    if (caption) rememberMetaPostCaption(cleanId, caption);
    return caption;
  } catch {
    return "";
  }
}
function recordStoreDiagnostic(storeId, status, detail) {
  const entry = {
    at: (/* @__PURE__ */ new Date()).toISOString(),
    status,
    detail
  };
  lastDiagnosticByStore.set(storeId, entry);
  setStoreDiagnosticRecord(storeId, entry);
}
function clearStoreDiagnostic(storeId) {
  lastDiagnosticByStore.delete(storeId);
  setStoreDiagnosticRecord(storeId, {
    at: (/* @__PURE__ */ new Date()).toISOString(),
    status: "idle",
    detail: ""
  });
}
function getStoreDiagnostic(storeId) {
  const mem = lastDiagnosticByStore.get(storeId);
  if (mem && mem.detail) return mem;
  const persisted = getStoreDiagnosticRecord(storeId);
  if (persisted && persisted.detail) return persisted;
  return null;
}
function pushStoreWebhookEvent(normalized) {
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
        text: normalized.text
      })
    ).catch((err) => {
      console.warn("[WebPush] Inbound event push warning:", err);
    });
  }
}
function checkStoreAiRateLimit(storeId) {
  const now = Date.now();
  const dayKey = new Date(now).toISOString().slice(0, 10);
  const existing = aiRateWindowByStore.get(storeId) ?? {
    minuteStart: now,
    minuteCount: 0,
    dayKey,
    dayCount: 0
  };
  if (now - existing.minuteStart >= 6e4) {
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
    Math.min(5e3, Math.round(Number(process.env.AI_DAILY_DRAFT_LIMIT_PER_STORE) || 100))
  );
  if (existing.minuteCount >= minuteLimit) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.minuteStart + 6e4 - now) / 1e3));
    aiRateWindowByStore.set(storeId, existing);
    return {
      allowed: false,
      retryAfterSec,
      reason: `AI draft rate limit reached for this store (${minuteLimit}/min). Please retry in ${retryAfterSec}s.`
    };
  }
  if (existing.dayCount >= dailyLimit) {
    aiRateWindowByStore.set(storeId, existing);
    return {
      allowed: false,
      reason: `Daily AI draft quota reached for this store (${dailyLimit}/day).`
    };
  }
  existing.minuteCount += 1;
  existing.dayCount += 1;
  aiRateWindowByStore.set(storeId, existing);
  return { allowed: true };
}
function parseMetaCatalogPrice(rawPrice) {
  if (typeof rawPrice === "number" && Number.isFinite(rawPrice)) {
    return Math.max(0, rawPrice);
  }
  if (typeof rawPrice === "string") {
    const cleaned = rawPrice.replace(/[^0-9.]/g, "");
    const parsed = Number.parseFloat(cleaned);
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  }
  return 0;
}
function normalizeSecretEnv(raw, varName) {
  let val = (raw ?? "").trim();
  if (varName && val.startsWith(`${varName}=`)) {
    val = val.slice(varName.length + 1).trim();
  }
  if (val.startsWith('"') && val.endsWith('"') || val.startsWith("'") && val.endsWith("'")) {
    val = val.slice(1, -1).trim();
  }
  return val;
}
function isPrivateIpAddress(ip) {
  const clean = ip.trim().toLowerCase();
  if (net.isIPv4(clean)) {
    const parts = clean.split(".").map(Number);
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    if (clean === "::" || clean === "::1" || clean.startsWith("fc") || clean.startsWith("fd") || clean.startsWith("fe80:") || clean.startsWith("::ffff:127.") || clean.startsWith("::ffff:10.") || clean.startsWith("::ffff:192.168.") || clean.startsWith("::ffff:169.254.")) {
      return true;
    }
    return false;
  }
  return true;
}
function isPrivatePreviewHost(hostname) {
  const host = hostname.trim().toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".local") || host.endsWith(".internal") || host.includes("ais-dev-");
}
function detectImageFormatFromBytes(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 255 && buf[1] === 216 && buf[2] === 255) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71) {
    return { mime: "image/png", ext: "png" };
  }
  if (buf[0] === 71 && buf[1] === 73 && buf[2] === 70 && buf[3] === 56) {
    return { mime: "image/gif", ext: "gif" };
  }
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}
async function fetchExternalImageSafely(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (isPrivatePreviewHost(parsed.hostname)) return null;
    const records2 = await dns.lookup(parsed.hostname, { all: true });
    if (records2.length === 0 || records2.some((r) => isPrivateIpAddress(r.address))) {
      return null;
    }
    const resp = await fetch(parsed.toString(), {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(8e3)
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
async function lookupMetaSenderName(senderId, channel, entityId, commentId) {
  const fallback = channel === "instagram" ? `Instagram Shopper (${senderId.slice(-4)})` : `Facebook Shopper (${senderId.slice(-4)})`;
  const pageToken = resolveMetaPageTokenByEntityId(entityId, channel);
  if (!pageToken || !/^[a-zA-Z0-9_-]+$/.test(senderId)) {
    return fallback;
  }
  const pickFbName = (data) => {
    const full = typeof data.name === "string" ? data.name.trim() : "";
    if (full) return full.slice(0, 90);
    const composed = `${data.first_name ?? ""} ${data.last_name ?? ""}`.trim();
    return composed ? composed.slice(0, 90) : "";
  };
  try {
    if (channel === "instagram") {
      for (const fields of ["name,username", "username"]) {
        const url = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(senderId)}`);
        url.searchParams.set("fields", fields);
        url.searchParams.set("access_token", pageToken);
        const resp = await fetch(url.toString());
        if (resp.ok) {
          const data = await resp.json();
          if (typeof data.name === "string" && data.name.trim()) {
            return data.name.trim().slice(0, 90);
          }
          if (typeof data.username === "string" && data.username.trim()) {
            return `@${data.username.replace(/^@/, "").trim().slice(0, 75)}`;
          }
        }
      }
    } else {
      for (const fields of ["first_name,last_name,name", "name"]) {
        const url = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(senderId)}`);
        url.searchParams.set("fields", fields);
        url.searchParams.set("access_token", pageToken);
        const resp = await fetch(url.toString());
        if (resp.ok) {
          const data = await resp.json();
          const resolved = pickFbName(data);
          if (resolved) return resolved;
        }
      }
      if (commentId && /^[a-zA-Z0-9_-]+$/.test(commentId) && commentId !== senderId) {
        const cUrl = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(commentId)}`);
        cUrl.searchParams.set("fields", "from{id,name}");
        cUrl.searchParams.set("access_token", pageToken);
        const cRes = await fetch(cUrl.toString());
        if (cRes.ok) {
          const cData = await cRes.json();
          if (typeof cData.from?.name === "string" && cData.from.name.trim()) {
            return cData.from.name.trim().slice(0, 90);
          }
        }
      }
    }
    const convPageId = channel === "instagram" ? resolveMetaPageId(void 0, entityId, "instagram") || entityId : entityId;
    if (convPageId && /^[a-zA-Z0-9_-]+$/.test(convPageId)) {
      const platform = channel === "instagram" ? "instagram" : "messenger";
      const participantFields = channel === "instagram" ? "participants{id,name,username}" : "participants";
      for (const withUserFilter of [true, false]) {
        const convUrl = new URL(
          `${META_GRAPH_BASE_URL}/${encodeURIComponent(convPageId)}/conversations`
        );
        convUrl.searchParams.set("platform", platform);
        if (withUserFilter) {
          convUrl.searchParams.set("user_id", senderId);
        } else {
          convUrl.searchParams.set("limit", "15");
        }
        convUrl.searchParams.set("fields", participantFields);
        convUrl.searchParams.set("access_token", pageToken);
        const convRes = await fetch(convUrl.toString());
        if (!convRes.ok) continue;
        const convJson = await convRes.json();
        for (const conv of convJson.data ?? []) {
          const match = conv.participants?.data?.find((p) => p.id === senderId);
          if (!match) continue;
          if (typeof match.name === "string" && match.name.trim()) {
            return match.name.trim().slice(0, 90);
          }
          if (typeof match.username === "string" && match.username.trim()) {
            return `@${match.username.replace(/^@/, "").trim().slice(0, 75)}`;
          }
        }
      }
    }
  } catch {
  }
  return fallback;
}
async function dispatchMetaGraphMessage(params) {
  const endpointNode = params.pageId?.trim() ? encodeURIComponent(params.pageId.trim()) : "me";
  const url = new URL(`${META_GRAPH_BASE_URL}/${endpointNode}/messages`);
  url.searchParams.set("access_token", params.pageToken);
  const isCommentReply = Boolean(params.commentId?.trim());
  const cleanRecipientId = normalizeMetaRecipientId(params.recipientId);
  if (!isCommentReply && !isValidMetaRecipientId(cleanRecipientId)) {
    const translated = translateMetaGraphError({
      code: 100,
      message: "Param recipient[id] must be a valid ID string",
      isCommentReply: false
    });
    return {
      ok: false,
      statusCode: 400,
      errorCode: 100,
      error: formatMetaErrorMessage(translated)
    };
  }
  const clampedText = clampMetaMessageText(params.text, params.channel, "dm");
  const recipientObj = isCommentReply ? { comment_id: params.commentId.trim() } : { id: cleanRecipientId };
  const payloadBody = isCommentReply ? {
    recipient: recipientObj,
    message: { text: clampedText }
  } : {
    messaging_type: "RESPONSE",
    recipient: recipientObj,
    message: { text: clampedText }
  };
  const metaResp = await fetch(url.toString(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payloadBody)
  });
  const metaData = await metaResp.json();
  if (!metaResp.ok || metaData.error) {
    const metaErr = metaData.error;
    console.warn(
      `[Meta Send] ${params.channel} ${isCommentReply ? "private_reply" : "dm"} failed (node=${endpointNode}, http=${metaResp.status}, code=${metaErr?.code ?? "n/a"}, subcode=${metaErr?.error_subcode ?? "n/a"}): ${metaErr?.message ?? "unknown"}`
    );
    const translated = translateMetaGraphError(
      {
        code: metaErr?.code,
        error_subcode: metaErr?.error_subcode,
        message: metaErr?.message,
        isCommentReply
      },
      "Meta Graph API rejected outbound message."
    );
    return {
      ok: false,
      statusCode: translated.category === "rate_limited" ? 429 : 502,
      errorCode: translated.code ?? void 0,
      error: formatMetaErrorMessage(translated)
    };
  }
  let imageAttached = false;
  let imageNotice;
  if (params.imageUrl && cleanRecipientId && !isCommentReply) {
    try {
      const imgResp = await fetch(url.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_type: "RESPONSE",
          recipient: { id: cleanRecipientId },
          message: {
            attachment: {
              type: "image",
              payload: {
                url: params.imageUrl,
                is_reusable: true
              }
            }
          }
        })
      });
      const imgData = await imgResp.json();
      if (imgResp.ok) {
        imageAttached = true;
      } else {
        imageNotice = imgData.error?.message || "QR image attachment skipped by Meta; payment link sent in text.";
      }
    } catch {
      imageNotice = "QR image attachment could not be fetched by Meta; payment link sent in text.";
    }
  }
  return {
    ok: true,
    statusCode: 200,
    messageId: metaData.message_id ?? null,
    imageAttached,
    imageNotice
  };
}
async function dispatchMetaPublicCommentReply(params) {
  const edge = params.channel === "instagram" ? "replies" : "comments";
  const url = new URL(
    `${META_GRAPH_BASE_URL}/${encodeURIComponent(params.commentId.trim())}/${edge}`
  );
  const clampedText = clampMetaMessageText(params.text, params.channel, "comment");
  url.searchParams.set("access_token", params.pageToken);
  if (params.channel === "instagram") {
    url.searchParams.set("message", clampedText);
  }
  const resp = await fetch(
    url.toString(),
    params.channel === "instagram" ? { method: "POST" } : {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: clampedText })
    }
  );
  const data = await resp.json();
  if (!resp.ok || data.error) {
    const metaErr = data.error;
    console.warn(
      `[Meta Send] ${params.channel} public_comment failed (http=${resp.status}, code=${metaErr?.code ?? "n/a"}, subcode=${metaErr?.error_subcode ?? "n/a"}): ${metaErr?.message ?? "unknown"}`
    );
    const translated = translateMetaGraphError(
      {
        code: metaErr?.code,
        error_subcode: metaErr?.error_subcode,
        message: metaErr?.message,
        isCommentReply: true
      },
      "Meta Graph API rejected public comment reply."
    );
    return {
      ok: false,
      statusCode: translated.category === "rate_limited" ? 429 : 502,
      error: formatMetaErrorMessage(translated)
    };
  }
  return {
    ok: true,
    statusCode: 200,
    commentReplyId: data.id ?? null
  };
}
async function dispatchWhatsAppMessage(params) {
  const digits = params.recipientPhone.replace(/^wa:/i, "").replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 18) {
    return {
      ok: false,
      statusCode: 400,
      error: "Invalid WhatsApp recipient phone number."
    };
  }
  const endpoint = `${META_GRAPH_BASE_URL}/${encodeURIComponent(
    params.phoneNumberId.trim()
  )}/messages`;
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: digits,
      type: "text",
      text: {
        preview_url: false,
        body: params.text.trim().slice(0, 4096)
      }
    })
  });
  const data = await resp.json();
  if (!resp.ok || data.error) {
    const waErr = data.error;
    const translated = translateMetaGraphError(
      {
        code: waErr?.code,
        error_subcode: waErr?.error_subcode,
        message: waErr?.message,
        isCommentReply: false
      },
      "WhatsApp Cloud API rejected outbound message."
    );
    return {
      ok: false,
      statusCode: translated.category === "rate_limited" ? 429 : 502,
      error: formatMetaErrorMessage(translated)
    };
  }
  let imageAttached = false;
  let imageNotice;
  if (params.imageUrl) {
    try {
      const imgRes = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: digits,
          type: "image",
          image: {
            link: params.imageUrl
          }
        })
      });
      const imgData = await imgRes.json();
      if (imgRes.ok && !imgData.error) {
        imageAttached = true;
      } else {
        imageNotice = imgData.error?.message || "QR image attachment skipped by WhatsApp; payment link sent in text.";
      }
    } catch {
      imageNotice = "QR image attachment could not be fetched by WhatsApp; payment link sent in text.";
    }
  }
  return {
    ok: true,
    statusCode: 200,
    messageId: data.messages?.[0]?.id ?? null,
    imageAttached,
    imageNotice
  };
}
async function subscribePageToMetaWebhooks(pageToken) {
  try {
    const subUrl = new URL(`${META_GRAPH_BASE_URL}/me/subscribed_apps`);
    subUrl.searchParams.set("access_token", pageToken);
    subUrl.searchParams.set("subscribed_fields", "messages,messaging_postbacks,feed");
    const resp = await fetch(subUrl.toString(), { method: "POST" });
    const data = await resp.json();
    if (!resp.ok || data.error) {
      return {
        ok: false,
        error: data.error?.message || "Meta rejected Page subscription request."
      };
    }
    return { ok: Boolean(data.success) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to subscribe Page."
    };
  }
}
async function subscribeWabaToMetaWebhooks(wabaId, accessToken) {
  if (!wabaId || !accessToken) {
    return { ok: false, error: "Missing WABA ID for webhook subscription." };
  }
  try {
    const resp = await fetch(
      `${META_GRAPH_BASE_URL}/${encodeURIComponent(wabaId)}/subscribed_apps`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`
        }
      }
    );
    const data = await resp.json();
    if (!resp.ok || data.error) {
      return {
        ok: false,
        error: data.error?.message || "Meta rejected WhatsApp webhook subscription."
      };
    }
    return { ok: Boolean(data.success) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to subscribe WhatsApp WABA."
    };
  }
}
async function verifySellerSession(req) {
  if (!adminApp) return null;
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return null;
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    if (!decoded.email_verified) {
      return null;
    }
    return {
      uid: decoded.uid,
      idToken: token,
      email: typeof decoded.email === "string" ? decoded.email.trim().toLowerCase() : void 0
    };
  } catch {
    return null;
  }
}
async function isStoreMemberViaUserToken(uid, storeId, idToken) {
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
        ...firebaseWebApiKey ? { "x-goog-api-key": firebaseWebApiKey } : {}
      }
    });
    const allowed = resp.ok;
    staffMembershipCache.set(cacheKey, {
      allowed,
      expiresAt: Date.now() + (allowed ? 3e4 : 5e3)
    });
    return allowed;
  } catch {
    return false;
  }
}
async function verifyStoreAccess(req, rawStoreId, requireOwner = false) {
  const session = await verifySellerSession(req);
  if (!session) {
    return { ok: false, status: 401, error: "Authentication required." };
  }
  const candidate = typeof rawStoreId === "string" && rawStoreId.trim() ? rawStoreId.trim() : session.uid;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(candidate)) {
    return { ok: false, status: 400, error: "Invalid storeId." };
  }
  if (candidate === session.uid) {
    registerKnownStore(candidate);
    return {
      ok: true,
      uid: session.uid,
      storeId: candidate,
      role: "owner",
      email: session.email
    };
  }
  if (requireOwner) {
    return { ok: false, status: 403, error: "Only the shop owner can perform this action." };
  }
  const isMember = await isStoreMemberViaUserToken(session.uid, candidate, session.idToken);
  if (!isMember) {
    return { ok: false, status: 403, error: "You do not have access to this store workspace." };
  }
  registerKnownStore(candidate);
  return {
    ok: true,
    uid: session.uid,
    storeId: candidate,
    role: "sales_rep",
    email: session.email
  };
}
async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(cookieParser());
  app.use(express.urlencoded({ extended: false, limit: "256kb" }));
  app.use(
    express.json({
      limit: "8mb",
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      }
    })
  );
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.get("/api/health/readiness", (_req, res) => {
    const appUrl = getAppUrl();
    const domainSource = getCanonicalDomainSource();
    const isHttps = appUrl.startsWith("https://");
    const trustedOrigins = getTrustedOrigins();
    const metaAppIdConfigured = Boolean(normalizeSecretEnv(process.env["META_APP_ID"], "META_APP_ID"));
    const metaAppSecretConfigured = Boolean(
      normalizeSecretEnv(process.env["META_APP_SECRET"], "META_APP_SECRET")
    );
    const metaVerifyTokenConfigured = Boolean(
      normalizeSecretEnv(process.env["META_WEBHOOK_VERIFY_TOKEN"], "META_WEBHOOK_VERIFY_TOKEN")
    );
    const metaEncryptionKeyConfigured = Boolean(
      normalizeSecretEnv(process.env["META_TOKEN_ENCRYPTION_KEY"], "META_TOKEN_ENCRYPTION_KEY")
    );
    const cloudinaryConfigured = isCloudinaryConfigured();
    const localRuntimeCacheEnabled = isLocalRuntimeCacheEnabled();
    const explicitEncryptionKey = isUsingExplicitEncryptionKey();
    const geminiConfigured = Boolean(process.env["GEMINI_API_KEY"]?.trim());
    const coreReady = metaAppIdConfigured && metaAppSecretConfigured && metaVerifyTokenConfigured && isHttps;
    res.json({
      ok: true,
      checkedAt: (/* @__PURE__ */ new Date()).toISOString(),
      coreReady,
      appUrl,
      domainSource,
      isHttps,
      trustedOriginCount: trustedOrigins.length,
      metaGraphApiVersion: META_GRAPH_API_VERSION,
      cloudinaryConfigured,
      mediaStorageMode: cloudinaryConfigured ? "cloudinary" : "local_disk",
      runtimeCacheMode: localRuntimeCacheEnabled ? "local_atomic_cache" : "stateless_memory",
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
        cloudinaryConfigured
      },
      webhookQueue: { ...webhookQueueStats },
      lastWebhookVerify: globalVerifyDiagnostic
    });
  });
  registerSocialConnectRoutes(app, {
    verifyStoreAccess,
    normalizeSecretEnv,
    subscribePageToMetaWebhooks,
    subscribeWabaToMetaWebhooks,
    recordStoreDiagnostic,
    clearStoreDiagnostic,
    getStoreDiagnostic
  });
  registerMediaAndQrRoutes(app, { verifyStoreAccess, getAppUrl });
  registerPathaoRoutes(app, { verifyStoreAccess });
  registerCourierRoutes(app, { verifyStoreAccess });
  registerPushRoutes(app, { verifyStoreAccess });
  registerCheckoutDraftRoutes(app, { verifyStoreAccess });
  app.get("/api/whatsapp/status", async (req, res) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { uid, storeId, role } = access;
    const creds = resolveWhatsAppCredentials(storeId);
    const bound = getStoreWhatsApp(storeId);
    const appId = normalizeSecretEnv(process.env["META_APP_ID"], "META_APP_ID");
    const appSecret = normalizeSecretEnv(process.env["META_APP_SECRET"], "META_APP_SECRET");
    const waSessionId = req.cookies?.[WA_SESSION_COOKIE_NAME];
    const waSession = getWaOAuthSession(waSessionId);
    const validWaSession = waSession && waSession.uid === uid && waSession.storeId === storeId ? waSession : null;
    res.json({
      connected: Boolean(creds),
      phoneNumberId: creds?.phoneNumberId ?? "",
      wabaId: creds?.wabaId ?? "",
      displayPhone: creds?.displayPhone ?? "",
      verifiedName: creds?.verifiedName ?? "",
      usingEnvFallback: false,
      envFallbackBlockedBySaasGuard: false,
      waOAuthConfigured: Boolean(appId && appSecret),
      usingWaConfigId: false,
      sessionConnected: Boolean(validWaSession),
      availablePhones: validWaSession ? validWaSession.phones.map((p) => ({
        phoneNumberId: p.phoneNumberId,
        wabaId: p.wabaId,
        wabaName: p.wabaName || "",
        displayPhone: p.displayPhone,
        verifiedName: p.verifiedName
      })) : [],
      sealedConnection: bound && role === "owner" ? sealConnectedWhatsApp(bound) || null : null,
      webhookUrl: `${getAppUrl()}/api/webhooks/whatsapp`
    });
  });
  app.post("/api/whatsapp/connect", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const phoneNumberId = typeof body?.phoneNumberId === "string" ? body.phoneNumberId.trim() : "";
    const wabaId = typeof body?.wabaId === "string" ? body.wabaId.trim().slice(0, 64) : "";
    const accessToken = typeof body?.accessToken === "string" ? body.accessToken.trim() : "";
    if (!/^\d{5,40}$/.test(phoneNumberId)) {
      res.status(400).json({
        ok: false,
        error: "Enter a valid numeric WhatsApp Phone Number ID from Meta Developer Console."
      });
      return;
    }
    if (!accessToken || accessToken.length < 20) {
      res.status(400).json({
        ok: false,
        error: "Enter a valid WhatsApp Cloud API System User / Permanent Access Token."
      });
      return;
    }
    try {
      const verifyUrl = new URL(
        `${META_GRAPH_BASE_URL}/${encodeURIComponent(phoneNumberId)}`
      );
      verifyUrl.searchParams.set("fields", "display_phone_number,verified_name");
      const waRes = await fetch(verifyUrl.toString(), {
        headers: {
          Authorization: `Bearer ${accessToken}`
        }
      });
      const waData = await waRes.json();
      if (!waRes.ok || waData.error) {
        res.status(502).json({
          ok: false,
          error: waData.error?.message || "Meta rejected this WhatsApp Phone Number ID or Access Token."
        });
        return;
      }
      const account = {
        phoneNumberId,
        wabaId,
        displayPhone: String(waData.display_phone_number || phoneNumberId).slice(0, 40),
        verifiedName: String(waData.verified_name || "WhatsApp Business").slice(0, 120),
        accessToken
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
        sealedConnection: sealConnectedWhatsApp(account) || null
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "Failed to verify WhatsApp credentials with Meta."
      });
    }
  });
  app.post("/api/whatsapp/hydrate", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const sealedToken = typeof body?.sealedToken === "string" ? body.sealedToken.trim() : "";
    if (!sealedToken) {
      res.status(400).json({ ok: false, error: "Missing sealed WhatsApp connection token." });
      return;
    }
    const account = unsealConnectedWhatsApp(sealedToken);
    if (!account) {
      res.status(400).json({
        ok: false,
        keyMismatch: true,
        error: "Saved WhatsApp credentials could not be unlocked on this server. Re-connect WhatsApp in Store Setup & Channels."
      });
      return;
    }
    bindStoreWhatsApp(storeId, account);
    res.json({
      ok: true,
      phoneNumberId: account.phoneNumberId,
      wabaId: account.wabaId,
      displayPhone: account.displayPhone,
      verifiedName: account.verifiedName
    });
  });
  app.post("/api/whatsapp/disconnect", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: "Forbidden origin." });
      return;
    }
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const waSessionId = req.cookies?.[WA_SESSION_COOKIE_NAME];
    deleteWaOAuthSession(waSessionId);
    unbindStoreWhatsApp(access.storeId);
    res.clearCookie(WA_SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS2);
    res.json({ ok: true });
  });
  const ESEWA_SANDBOX_PRODUCT_CODE = "EPAYTEST";
  const ESEWA_SANDBOX_SECRET_KEY = "8gBm/:&EnhH.1/q";
  const ESEWA_FORM_ENDPOINTS = {
    sandbox: "https://rc-epay.esewa.com.np/api/epay/main/v2/form",
    live: "https://epay.esewa.com.np/api/epay/main/v2/form"
  };
  const ESEWA_STATUS_ENDPOINTS = {
    sandbox: [
      "https://rc-epay.esewa.com.np/api/epay/transaction/status/",
      "https://rc.esewa.com.np/api/epay/transaction/status/"
    ],
    live: [
      "https://epay.esewa.com.np/api/epay/transaction/status/",
      "https://esewa.com.np/api/epay/transaction/status/"
    ]
  };
  const resolveCheckoutReturnOrigin = (req) => {
    const rawForwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
    const rawHost = rawForwardedHost || String(req.headers.host || "").split(",")[0].trim();
    const rawProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
    const isLoopbackHost = (host) => /^(localhost|127\.0\.0\.1|\[\:\:1\])(:\d+)?$/i.test(host.trim());
    const derivedProto = rawProto === "http" || rawProto === "https" ? rawProto : rawHost && isLoopbackHost(rawHost) ? "http" : "https";
    const derivedOrigin = rawHost ? `${derivedProto}://${rawHost}` : "";
    const extractOrigin = (raw) => {
      if (!raw || typeof raw !== "string") return "";
      try {
        const parsed = new URL(raw.trim());
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
        return parsed.origin;
      } catch {
        return "";
      }
    };
    const reqOrigin = extractOrigin(typeof req.headers.origin === "string" ? req.headers.origin : void 0) || extractOrigin(typeof req.headers.referer === "string" ? req.headers.referer : void 0);
    if (reqOrigin) {
      try {
        const parsed = new URL(reqOrigin);
        const host = parsed.hostname.toLowerCase();
        const isTrustedCloudHost = parsed.protocol === "https:" && (host.endsWith(".run.app") || host.endsWith(".web.app") || host.endsWith(".firebaseapp.com"));
        const isLocalOrigin = host === "localhost" || host === "127.0.0.1";
        if (isAllowedRequestOrigin(reqOrigin) || derivedOrigin && reqOrigin === derivedOrigin || isTrustedCloudHost || isLocalOrigin) {
          return reqOrigin;
        }
      } catch {
      }
    }
    return derivedOrigin || getAppUrl();
  };
  const esewaPendingSessions = /* @__PURE__ */ new Map();
  const esewaVerifiedTransactions = /* @__PURE__ */ new Map();
  const formatEsewaCents = (cents) => {
    const clean = Math.max(0, Math.round(cents));
    if (clean % 100 === 0) return String(clean / 100);
    return (clean / 100).toFixed(2).replace(/0$/, "");
  };
  const parseEsewaAmountNum = (raw) => {
    const cleaned = String(raw ?? "").replace(/,/g, "").trim();
    const num = Number.parseFloat(cleaned);
    return Number.isFinite(num) ? num : NaN;
  };
  const formatAmountForQuery = (val) => formatEsewaCents(Math.round(val * 100));
  const decodeFirestoreRestValue = (val) => {
    if (!val || typeof val !== "object") return void 0;
    const obj = val;
    if ("stringValue" in obj) return String(obj.stringValue ?? "");
    if ("booleanValue" in obj) return Boolean(obj.booleanValue);
    if ("integerValue" in obj) return Number(obj.integerValue ?? 0);
    if ("doubleValue" in obj) return Number(obj.doubleValue ?? 0);
    if ("nullValue" in obj) return null;
    if ("arrayValue" in obj) {
      const arr = obj.arrayValue?.values ?? [];
      return arr.map((item) => decodeFirestoreRestValue(item));
    }
    if ("mapValue" in obj) {
      const fields = obj.mapValue?.fields ?? {};
      const out = {};
      for (const [k, v] of Object.entries(fields)) {
        out[k] = decodeFirestoreRestValue(v);
      }
      return out;
    }
    return void 0;
  };
  const fetchPublicFirestoreDoc = async (docPath) => {
    if (!firebaseProjectId) return null;
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseProjectId
      )}/databases/${encodeURIComponent(firebaseDatabaseId)}/documents/${docPath}`;
      const resp = await fetch(url, {
        headers: firebaseWebApiKey ? { "x-goog-api-key": firebaseWebApiKey } : void 0,
        signal: AbortSignal.timeout(8e3)
      });
      if (!resp.ok) return null;
      const json = await resp.json();
      if (!json.fields) return null;
      const decoded = {};
      for (const [k, v] of Object.entries(json.fields)) {
        decoded[k] = decodeFirestoreRestValue(v);
      }
      return decoded;
    } catch {
      return null;
    }
  };
  const verifyEsewaStatusServerToServer = async (params) => {
    const endpoints = ESEWA_STATUS_ENDPOINTS[params.env];
    let lastError = "Could not reach eSewa verification server.";
    for (const base of endpoints) {
      const url = new URL(base);
      url.searchParams.set("product_code", params.productCode);
      url.searchParams.set("total_amount", formatAmountForQuery(params.totalAmount));
      url.searchParams.set("transaction_uuid", params.transactionUuid);
      try {
        const resp = await fetch(url.toString(), {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(8e3)
        });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          lastError = String(json.error_message || "") || `eSewa status check returned HTTP ${resp.status}.`;
          if (resp.status >= 500 || resp.status === 404) {
            continue;
          }
          return {
            verified: false,
            status: String(json.status || "ERROR"),
            refId: "",
            totalAmount: 0,
            error: lastError
          };
        }
        const remoteStatus = String(json.status || "").trim().toUpperCase();
        const remoteAmount = parseEsewaAmountNum(json.total_amount);
        const remoteCode = String(json.product_code || params.productCode).trim();
        const refId = String(json.ref_id || json.transaction_code || "").trim();
        const amountMatches = Number.isFinite(remoteAmount) && Math.abs(remoteAmount - params.totalAmount) < 0.02;
        const codeMatches = remoteCode === params.productCode;
        const verified = remoteStatus === "COMPLETE" && amountMatches && codeMatches;
        return {
          verified,
          status: remoteStatus || "UNKNOWN",
          refId,
          totalAmount: Number.isFinite(remoteAmount) ? remoteAmount : params.totalAmount,
          ...verified ? {} : {
            error: remoteStatus !== "COMPLETE" ? `eSewa transaction status is ${remoteStatus || "NOT COMPLETE"}.` : "eSewa transaction amount or merchant code mismatch."
          }
        };
      } catch (err) {
        lastError = err instanceof Error ? `Could not reach eSewa verification server (${new URL(base).hostname}): ${err.message}` : "Could not reach eSewa verification server.";
      }
    }
    return {
      verified: false,
      status: "UNREACHABLE",
      refId: "",
      totalAmount: 0,
      error: params.env === "sandbox" ? `eSewa Sandbox (${new URL(endpoints[0]).hostname}) timed out from this server. Their sandbox may be down or blocking cloud server IPs.` : lastError
    };
  };
  app.get("/api/esewa/status", async (req, res) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const cfg = getStoreEsewa(access.storeId);
    res.json({
      configured: Boolean(cfg),
      env: cfg?.env ?? "sandbox",
      productCode: cfg?.productCode ?? ""
    });
  });
  app.post("/api/esewa/connect", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const usePreset = Boolean(body?.useSandboxPreset);
    const env = !usePreset && body?.env === "live" ? "live" : "sandbox";
    let productCode = typeof body?.productCode === "string" ? body.productCode.trim().slice(0, 80) : "";
    let secretKey = typeof body?.secretKey === "string" ? body.secretKey.trim() : "";
    if (usePreset || env === "sandbox" && productCode === ESEWA_SANDBOX_PRODUCT_CODE && !secretKey) {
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
        error: "Enter a valid eSewa Merchant / Product Code (e.g. EPAYTEST for Sandbox)."
      });
      return;
    }
    if (!secretKey || secretKey.length < 6 || secretKey.length > 256) {
      res.status(400).json({
        ok: false,
        error: "Enter your eSewa merchant Secret Key."
      });
      return;
    }
    const cfg = { env, productCode, secretKey };
    bindStoreEsewa(storeId, cfg);
    res.json({
      ok: true,
      configured: true,
      env: cfg.env,
      productCode: cfg.productCode,
      sealedConnection: sealConnectedEsewa(cfg) || null
    });
  });
  app.post("/api/esewa/hydrate", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const sealedToken = typeof body?.sealedToken === "string" ? body.sealedToken.trim() : "";
    if (!sealedToken) {
      res.status(400).json({ ok: false, error: "Missing sealed eSewa gateway config." });
      return;
    }
    let cfg = unsealConnectedEsewa(sealedToken);
    let reSealedConnection = null;
    if (!cfg) {
      const reqProductCode = typeof body?.productCode === "string" ? body.productCode.trim() : "";
      const reqEnv = body?.env === "live" ? "live" : "sandbox";
      if (reqEnv === "sandbox" && reqProductCode === ESEWA_SANDBOX_PRODUCT_CODE) {
        cfg = {
          env: "sandbox",
          productCode: ESEWA_SANDBOX_PRODUCT_CODE,
          secretKey: ESEWA_SANDBOX_SECRET_KEY
        };
        reSealedConnection = sealConnectedEsewa(cfg) || null;
      } else {
        const storefrontDoc = await fetchPublicFirestoreDoc(
          `stores/${encodeURIComponent(access.storeId)}/public/storefront`
        ).catch(() => null);
        const publicCode = typeof storefrontDoc?.esewaProductCode === "string" ? storefrontDoc.esewaProductCode.trim() : "";
        if (storefrontDoc?.esewaEnabled === true && storefrontDoc?.esewaEnv !== "live" && (!publicCode || publicCode === ESEWA_SANDBOX_PRODUCT_CODE)) {
          cfg = {
            env: "sandbox",
            productCode: ESEWA_SANDBOX_PRODUCT_CODE,
            secretKey: ESEWA_SANDBOX_SECRET_KEY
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
        error: "Saved eSewa credentials could not be unlocked. Re-save your eSewa settings."
      });
      return;
    }
    bindStoreEsewa(access.storeId, cfg);
    res.json({
      ok: true,
      configured: true,
      env: cfg.env,
      productCode: cfg.productCode,
      ...reSealedConnection ? { sealedConnection: reSealedConnection } : {}
    });
  });
  app.post("/api/esewa/disconnect", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: "Forbidden origin." });
      return;
    }
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    unbindStoreEsewa(access.storeId);
    res.json({ ok: true });
  });
  app.post("/api/esewa/initiate", async (req, res) => {
    const body = req.body;
    const storeId = typeof body?.storeId === "string" ? body.storeId.trim() : "";
    const productId = typeof body?.productId === "string" ? body.productId.trim() : "";
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(storeId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(productId)) {
      res.status(400).json({ ok: false, error: "Invalid store or product identifier." });
      return;
    }
    const qty = Math.max(1, Math.min(100, Math.round(Number(body?.qty) || 1)));
    const deliveryZone = body?.deliveryZone === "outside_valley" || body?.deliveryZone === "pickup" ? body.deliveryZone : "inside_valley";
    const customerName = typeof body?.customerName === "string" ? body.customerName.trim().slice(0, 100) : "";
    const customerPhone = typeof body?.customerPhone === "string" ? body.customerPhone.trim().slice(0, 32) : "";
    const shippingAddressRaw = typeof body?.shippingAddress === "string" ? body.shippingAddress.trim().slice(0, 300) : "";
    const selectedVariant = typeof body?.selectedVariant === "string" ? body.selectedVariant.trim().slice(0, 80) : "";
    const conversationId = typeof body?.conversationId === "string" ? body.conversationId.trim().slice(0, 128) : "";
    const channel = body?.channel === "facebook" || body?.channel === "instagram" || body?.channel === "whatsapp" ? body.channel : "web";
    if (!customerName || customerPhone.length < 3) {
      res.status(400).json({ ok: false, error: "Please enter your name and phone number." });
      return;
    }
    if (deliveryZone !== "pickup" && !shippingAddressRaw) {
      res.status(400).json({ ok: false, error: "Please enter your delivery address." });
      return;
    }
    const [storefrontDoc, productDoc] = await Promise.all([
      fetchPublicFirestoreDoc(`stores/${encodeURIComponent(storeId)}/public/storefront`),
      fetchPublicFirestoreDoc(
        `stores/${encodeURIComponent(storeId)}/products/${encodeURIComponent(productId)}`
      )
    ]);
    if (!storefrontDoc || !productDoc) {
      res.status(404).json({ ok: false, error: "Product or store checkout info not found." });
      return;
    }
    if (storefrontDoc.esewaEnabled !== true) {
      res.status(400).json({ ok: false, error: "eSewa checkout is not enabled for this shop." });
      return;
    }
    const active = productDoc.active !== false;
    const stock = Math.max(0, Math.round(Number(productDoc.stock ?? 0)));
    if (!active || stock <= 0) {
      res.status(400).json({ ok: false, error: "This product is currently out of stock." });
      return;
    }
    if (qty > stock) {
      res.status(400).json({ ok: false, error: `Only ${stock} unit(s) available in stock.` });
      return;
    }
    let esewaCfg = getStoreEsewa(storeId);
    const publicEnv = storefrontDoc.esewaEnv === "live" ? "live" : "sandbox";
    const publicCode = typeof storefrontDoc.esewaProductCode === "string" ? storefrontDoc.esewaProductCode.trim() : "";
    if (!esewaCfg && publicEnv === "sandbox" && (!publicCode || publicCode === ESEWA_SANDBOX_PRODUCT_CODE)) {
      esewaCfg = {
        env: "sandbox",
        productCode: ESEWA_SANDBOX_PRODUCT_CODE,
        secretKey: ESEWA_SANDBOX_SECRET_KEY
      };
    }
    if (!esewaCfg) {
      res.status(400).json({
        ok: false,
        error: "eSewa live gateway needs activation by the shop owner in Store Setup."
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
      deliveryZone,
      insideFee,
      outsideFee,
      subtotal: unitPrice * qty,
      freeShippingThreshold: Number(storefrontDoc.freeShippingThreshold ?? 0)
    });
    const shippingFee = shippingCalc.effectiveFee;
    const amountCents = Math.round(unitPrice * qty * 100);
    const deliveryCents = Math.round(shippingFee * 100);
    const totalCents = amountCents + deliveryCents;
    if (totalCents <= 0) {
      res.status(400).json({ ok: false, error: "Order total must be greater than zero for eSewa." });
      return;
    }
    const amountStr = formatEsewaCents(amountCents);
    const deliveryStr = formatEsewaCents(deliveryCents);
    const totalAmountStr = formatEsewaCents(totalCents);
    const totalNum = totalCents / 100;
    const transactionUuid = `ESW-${Date.now()}-${crypto6.randomBytes(3).toString("hex")}`;
    const signedFieldNames = "total_amount,transaction_uuid,product_code";
    const message = `total_amount=${totalAmountStr},transaction_uuid=${transactionUuid},product_code=${esewaCfg.productCode}`;
    const signature = crypto6.createHmac("sha256", esewaCfg.secretKey).update(message).digest("base64");
    const safeBaseOrigin = resolveCheckoutReturnOrigin(req);
    const returnBase = `${safeBaseOrigin.replace(/\/+$/, "")}/buy/${encodeURIComponent(storeId)}/${encodeURIComponent(productId)}`;
    const successUrl = `${returnBase}?esewa=success`;
    const failureUrl = `${returnBase}?esewa=failure&tx=${encodeURIComponent(transactionUuid)}`;
    const now = Date.now();
    for (const [k, s] of esewaPendingSessions.entries()) {
      if (s.expiresAt <= now) esewaPendingSessions.delete(k);
    }
    if (esewaPendingSessions.size >= 2e3) {
      const oldest = esewaPendingSessions.keys().next().value;
      if (oldest) esewaPendingSessions.delete(oldest);
    }
    const shopLoc = typeof storefrontDoc.shopLocation === "string" ? storefrontDoc.shopLocation.trim() : "";
    const resolvedAddress = deliveryZone === "pickup" ? shippingAddressRaw || `Store Pickup (${shopLoc || "Shop Counter"})` : shippingAddressRaw;
    esewaPendingSessions.set(transactionUuid, {
      storeId,
      productId,
      productCode: esewaCfg.productCode,
      env: esewaCfg.env,
      totalNum,
      totalAmountStr,
      expiresAt: now + 60 * 60 * 1e3,
      draft: {
        productId,
        productName: typeof productDoc.name === "string" && productDoc.name.trim() ? productDoc.name.trim().slice(0, 120) : "Product",
        ...typeof productDoc.sku === "string" && productDoc.sku.trim() ? { productSku: productDoc.sku.trim().slice(0, 40) } : {},
        ...selectedVariant ? { selectedVariant } : {},
        qty,
        unitPrice,
        shippingFee,
        total: totalNum,
        currency: typeof storefrontDoc.currency === "string" && storefrontDoc.currency.trim() ? storefrontDoc.currency.trim() : "NPR",
        deliveryZone,
        customerName,
        customerPhone,
        shippingAddress: resolvedAddress,
        ...conversationId ? { conversationId } : {},
        channel
      }
    });
    res.json({
      ok: true,
      transactionUuid,
      env: esewaCfg.env,
      formUrl: ESEWA_FORM_ENDPOINTS[esewaCfg.env],
      fields: {
        amount: amountStr,
        tax_amount: "0",
        product_service_charge: "0",
        product_delivery_charge: deliveryStr,
        total_amount: totalAmountStr,
        transaction_uuid: transactionUuid,
        product_code: esewaCfg.productCode,
        success_url: successUrl,
        failure_url: failureUrl,
        signed_field_names: signedFieldNames,
        signature
      }
    });
  });
  app.post("/api/esewa/verify", async (req, res) => {
    const body = req.body;
    const storeId = typeof body?.storeId === "string" ? body.storeId.trim() : "";
    const encodedData = typeof body?.data === "string" ? body.data.trim() : "";
    const fallbackTx = typeof body?.transactionUuid === "string" ? body.transactionUuid.trim() : "";
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(storeId)) {
      res.status(400).json({ ok: false, verified: false, error: "Invalid store identifier." });
      return;
    }
    if (!encodedData || encodedData.length > 8e3) {
      res.status(400).json({ ok: false, verified: false, error: "Missing eSewa response payload." });
      return;
    }
    let decoded;
    try {
      const jsonText = Buffer.from(encodedData, "base64").toString("utf8");
      decoded = JSON.parse(jsonText);
    } catch {
      res.status(400).json({ ok: false, verified: false, error: "Invalid Base64 eSewa response." });
      return;
    }
    const txUuid = String(decoded.transaction_uuid || fallbackTx || "").trim();
    const productCode = String(decoded.product_code || "").trim();
    const statusStr = String(decoded.status || "").trim().toUpperCase();
    const decodedTotal = parseEsewaAmountNum(decoded.total_amount);
    const decodedRef = String(decoded.transaction_code || "").trim();
    const signedFieldsRaw = String(decoded.signed_field_names || "");
    const signatureRaw = String(decoded.signature || "").trim();
    if (!txUuid || !productCode || !Number.isFinite(decodedTotal)) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: "Incomplete eSewa payment callback fields."
      });
      return;
    }
    const pending = esewaPendingSessions.get(txUuid);
    if (pending && pending.storeId !== storeId) {
      res.status(403).json({
        ok: false,
        verified: false,
        error: "Transaction does not belong to this storefront."
      });
      return;
    }
    let esewaCfg = getStoreEsewa(storeId);
    if (!esewaCfg) {
      const storefrontDoc = await fetchPublicFirestoreDoc(
        `stores/${encodeURIComponent(storeId)}/public/storefront`
      );
      if (storefrontDoc?.esewaEnabled === true && storefrontDoc?.esewaEnv !== "live" && productCode === ESEWA_SANDBOX_PRODUCT_CODE) {
        esewaCfg = {
          env: "sandbox",
          productCode: ESEWA_SANDBOX_PRODUCT_CODE,
          secretKey: ESEWA_SANDBOX_SECRET_KEY
        };
      }
    }
    if (!esewaCfg) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: "Store eSewa gateway secret is not loaded on the server."
      });
      return;
    }
    if (productCode !== esewaCfg.productCode) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: "eSewa merchant product code mismatch."
      });
      return;
    }
    if (signedFieldsRaw && signatureRaw) {
      const fieldNames = signedFieldsRaw.split(",").map((s) => s.trim()).filter(Boolean);
      const sigMessage = fieldNames.map((name) => `${name}=${String(decoded[name] ?? "")}`).join(",");
      const expectedSig = crypto6.createHmac("sha256", esewaCfg.secretKey).update(sigMessage).digest("base64");
      const a = Buffer.from(expectedSig, "utf8");
      const b = Buffer.from(signatureRaw, "utf8");
      if (a.length !== b.length || !crypto6.timingSafeEqual(a, b)) {
        res.status(400).json({
          ok: false,
          verified: false,
          error: "eSewa callback signature verification failed."
        });
        return;
      }
    }
    if (statusStr !== "COMPLETE") {
      res.status(400).json({
        ok: false,
        verified: false,
        error: `eSewa payment did not complete (status: ${statusStr || "UNKNOWN"}).`
      });
      return;
    }
    const expectedTotal = pending ? pending.totalNum : decodedTotal;
    if (Math.abs(decodedTotal - expectedTotal) >= 0.02) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: "Paid amount does not match expected checkout total."
      });
      return;
    }
    const statusCheck = await verifyEsewaStatusServerToServer({
      env: pending?.env ?? esewaCfg.env,
      productCode: esewaCfg.productCode,
      totalAmount: expectedTotal,
      transactionUuid: txUuid
    });
    if (!statusCheck.verified) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: statusCheck.error || "eSewa transaction could not be verified."
      });
      return;
    }
    const verifiedRef = statusCheck.refId || decodedRef || txUuid;
    const now = Date.now();
    if (esewaVerifiedTransactions.size >= 5e3) {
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
      expiresAt: now + 24 * 60 * 60 * 1e3
    });
    res.json({
      ok: true,
      verified: true,
      transactionUuid: txUuid,
      transactionCode: verifiedRef,
      totalAmount: expectedTotal,
      env: pending?.env ?? esewaCfg.env,
      draft: pending?.draft ?? null
    });
  });
  app.post("/api/esewa/check-status", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, verified: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const txUuid = typeof body?.transactionUuid === "string" ? body.transactionUuid.trim().slice(0, 120) : "";
    const totalNum = Number(body?.total ?? 0);
    if (!txUuid || !Number.isFinite(totalNum) || totalNum <= 0) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: "Valid transaction UUID and amount are required to verify eSewa payment."
      });
      return;
    }
    const cached = esewaVerifiedTransactions.get(txUuid);
    if (cached && cached.expiresAt > Date.now() && cached.storeId === storeId && Math.abs(cached.totalAmount - totalNum) < 0.02) {
      res.json({
        ok: true,
        verified: true,
        refId: cached.refId,
        totalAmount: cached.totalAmount,
        status: "COMPLETE"
      });
      return;
    }
    let esewaCfg = getStoreEsewa(storeId);
    const reqCode = typeof body?.productCode === "string" ? body.productCode.trim() : "";
    if (!esewaCfg && reqCode === ESEWA_SANDBOX_PRODUCT_CODE) {
      esewaCfg = {
        env: "sandbox",
        productCode: ESEWA_SANDBOX_PRODUCT_CODE,
        secretKey: ESEWA_SANDBOX_SECRET_KEY
      };
    }
    if (!esewaCfg) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: "eSewa gateway credentials are not loaded on the server."
      });
      return;
    }
    const statusCheck = await verifyEsewaStatusServerToServer({
      env: esewaCfg.env,
      productCode: esewaCfg.productCode,
      totalAmount: totalNum,
      transactionUuid: txUuid
    });
    if (!statusCheck.verified) {
      res.json({
        ok: false,
        verified: false,
        status: statusCheck.status,
        error: statusCheck.error || "Payment not confirmed as COMPLETE by eSewa."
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
      expiresAt: Date.now() + 24 * 60 * 60 * 1e3
    });
    res.json({
      ok: true,
      verified: true,
      refId: statusCheck.refId || txUuid,
      totalAmount: statusCheck.totalAmount,
      status: "COMPLETE"
    });
  });
  const KHALTI_INITIATE_ENDPOINTS = {
    sandbox: "https://dev.khalti.com/api/v2/epayment/initiate/",
    live: "https://khalti.com/api/v2/epayment/initiate/"
  };
  const KHALTI_LOOKUP_ENDPOINTS = {
    sandbox: "https://dev.khalti.com/api/v2/epayment/lookup/",
    live: "https://khalti.com/api/v2/epayment/lookup/"
  };
  const khaltiPendingSessions = /* @__PURE__ */ new Map();
  const khaltiVerifiedTransactions = /* @__PURE__ */ new Map();
  const cleanupKhaltiCaches = () => {
    const now = Date.now();
    for (const [key, entry] of khaltiPendingSessions.entries()) {
      if (entry.expiresAt <= now) khaltiPendingSessions.delete(key);
    }
    for (const [key, entry] of khaltiVerifiedTransactions.entries()) {
      if (entry.expiresAt <= now) khaltiVerifiedTransactions.delete(key);
    }
    if (khaltiPendingSessions.size > 2e3) {
      const firstKey = khaltiPendingSessions.keys().next().value;
      if (firstKey) khaltiPendingSessions.delete(firstKey);
    }
    if (khaltiVerifiedTransactions.size > 2e3) {
      const firstKey = khaltiVerifiedTransactions.keys().next().value;
      if (firstKey) khaltiVerifiedTransactions.delete(firstKey);
    }
  };
  const isAllowedKhaltiPaymentUrl = (rawUrl) => {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "https:") return false;
      const host = parsed.hostname.toLowerCase();
      return host === "khalti.com" || host.endsWith(".khalti.com");
    } catch {
      return false;
    }
  };
  const verifyKhaltiLookupServerToServer = async (params) => {
    const endpoint = KHALTI_LOOKUP_ENDPOINTS[params.env];
    try {
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Key ${params.secretKey}`,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({ pidx: params.pidx }),
        signal: AbortSignal.timeout(12e3)
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        return {
          verified: false,
          status: String(json.status || "ERROR"),
          transactionId: "",
          totalAmountPaisa: 0,
          error: String(json.detail || "") || `Khalti lookup returned HTTP ${resp.status}.`
        };
      }
      const statusStr = String(json.status || "").trim();
      const totalPaisa = Math.round(Number(json.total_amount ?? 0));
      const txId = String(json.transaction_id || "").trim();
      if (statusStr !== "Completed") {
        return {
          verified: false,
          status: statusStr || "PENDING",
          transactionId: txId,
          totalAmountPaisa: totalPaisa,
          error: statusStr ? `Khalti payment status is "${statusStr}".` : "Payment not completed yet."
        };
      }
      if (params.expectedPaisa !== void 0 && Math.abs(totalPaisa - params.expectedPaisa) > 1) {
        return {
          verified: false,
          status: "AMOUNT_MISMATCH",
          transactionId: txId,
          totalAmountPaisa: totalPaisa,
          error: "Paid amount does not match the order total."
        };
      }
      return {
        verified: true,
        status: "Completed",
        transactionId: txId || params.pidx,
        totalAmountPaisa: totalPaisa
      };
    } catch (err) {
      return {
        verified: false,
        status: "NETWORK_ERROR",
        transactionId: "",
        totalAmountPaisa: 0,
        error: err instanceof Error ? `Could not reach Khalti verification server: ${err.message}` : "Could not reach Khalti verification server."
      };
    }
  };
  app.get("/api/khalti/status", async (req, res) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const cfg = getStoreKhalti(access.storeId);
    res.json({
      configured: Boolean(cfg),
      env: cfg?.env ?? "sandbox",
      publicKey: cfg?.publicKey ?? "",
      merchantId: cfg?.merchantId ?? ""
    });
  });
  app.post("/api/khalti/connect", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const env = body?.env === "live" ? "live" : "sandbox";
    const publicKey = typeof body?.publicKey === "string" ? body.publicKey.trim().slice(0, 120) : "";
    const merchantId = typeof body?.merchantId === "string" ? body.merchantId.trim().slice(0, 80) : "";
    let secretKey = typeof body?.secretKey === "string" ? body.secretKey.trim() : "";
    if (!secretKey) {
      const existing = getStoreKhalti(storeId);
      if (existing && existing.env === env) {
        secretKey = existing.secretKey;
      }
    }
    if (!secretKey || secretKey.length < 10 || secretKey.length > 256) {
      res.status(400).json({
        ok: false,
        error: env === "sandbox" ? "Enter your Khalti Sandbox Live Secret Key from test-admin.khalti.com." : "Enter your Khalti Live Secret Key from admin.khalti.com."
      });
      return;
    }
    const cfg = {
      env,
      publicKey,
      merchantId,
      secretKey
    };
    bindStoreKhalti(storeId, cfg);
    res.json({
      ok: true,
      configured: true,
      env: cfg.env,
      publicKey: cfg.publicKey,
      merchantId: cfg.merchantId,
      sealedConnection: sealConnectedKhalti(cfg) || null
    });
  });
  app.post("/api/khalti/hydrate", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const sealedToken = typeof body?.sealedToken === "string" ? body.sealedToken.trim() : "";
    if (!sealedToken) {
      res.status(400).json({ ok: false, error: "Missing sealed Khalti gateway config." });
      return;
    }
    const cfg = unsealConnectedKhalti(sealedToken);
    if (!cfg) {
      res.json({
        ok: false,
        configured: false,
        keyMismatch: true,
        error: "Saved Khalti credentials could not be unlocked. Re-save your Khalti settings."
      });
      return;
    }
    bindStoreKhalti(access.storeId, cfg);
    res.json({
      ok: true,
      configured: true,
      env: cfg.env,
      publicKey: cfg.publicKey,
      merchantId: cfg.merchantId
    });
  });
  app.post("/api/khalti/disconnect", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: "Forbidden origin." });
      return;
    }
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    unbindStoreKhalti(access.storeId);
    res.json({ ok: true });
  });
  app.post("/api/khalti/initiate", async (req, res) => {
    cleanupKhaltiCaches();
    const body = req.body;
    const storeId = typeof body?.storeId === "string" ? body.storeId.trim() : "";
    const productId = typeof body?.productId === "string" ? body.productId.trim() : "";
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(storeId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(productId)) {
      res.status(400).json({ ok: false, error: "Invalid store or product identifier." });
      return;
    }
    const qty = Math.max(1, Math.min(100, Math.round(Number(body?.qty) || 1)));
    const deliveryZone = body?.deliveryZone === "outside_valley" || body?.deliveryZone === "pickup" ? body.deliveryZone : "inside_valley";
    const customerName = typeof body?.customerName === "string" ? body.customerName.trim().slice(0, 100) : "";
    const customerPhone = typeof body?.customerPhone === "string" ? body.customerPhone.trim().slice(0, 32) : "";
    const customerEmail = typeof body?.customerEmail === "string" ? body.customerEmail.trim().slice(0, 120) : "";
    const shippingAddressRaw = typeof body?.shippingAddress === "string" ? body.shippingAddress.trim().slice(0, 300) : "";
    const selectedVariant = typeof body?.selectedVariant === "string" ? body.selectedVariant.trim().slice(0, 80) : "";
    const conversationId = typeof body?.conversationId === "string" ? body.conversationId.trim().slice(0, 128) : "";
    const channel = body?.channel === "facebook" || body?.channel === "instagram" || body?.channel === "whatsapp" ? body.channel : "web";
    if (!customerName || customerPhone.length < 3) {
      res.status(400).json({ ok: false, error: "Please enter your name and phone number." });
      return;
    }
    if (deliveryZone !== "pickup" && !shippingAddressRaw) {
      res.status(400).json({ ok: false, error: "Please enter your delivery address." });
      return;
    }
    const [storefrontDoc, productDoc] = await Promise.all([
      fetchPublicFirestoreDoc(`stores/${encodeURIComponent(storeId)}/public/storefront`),
      fetchPublicFirestoreDoc(
        `stores/${encodeURIComponent(storeId)}/products/${encodeURIComponent(productId)}`
      )
    ]);
    if (!storefrontDoc || !productDoc) {
      res.status(404).json({ ok: false, error: "Product or store checkout info not found." });
      return;
    }
    if (storefrontDoc.khaltiEnabled !== true) {
      res.status(400).json({ ok: false, error: "Khalti checkout is not enabled for this shop." });
      return;
    }
    const active = productDoc.active !== false;
    const stock = Math.max(0, Math.round(Number(productDoc.stock ?? 0)));
    if (!active || stock <= 0) {
      res.status(400).json({ ok: false, error: "This product is currently out of stock." });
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
        error: "Khalti gateway needs activation by the shop owner in Channels & Integrations."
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
      deliveryZone,
      insideFee,
      outsideFee,
      subtotal: unitPrice * qty,
      freeShippingThreshold: Number(storefrontDoc.freeShippingThreshold ?? 0)
    });
    const shippingFee = shippingCalc.effectiveFee;
    const totalCents = Math.round(unitPrice * qty * 100) + Math.round(shippingFee * 100);
    if (totalCents < 1e3) {
      res.status(400).json({
        ok: false,
        error: "Khalti requires a minimum order total of NPR 10.00."
      });
      return;
    }
    const totalNum = totalCents / 100;
    const purchaseOrderId = `KHT-${Date.now()}-${crypto6.randomBytes(3).toString("hex")}`;
    const productName = String(productDoc.name || "Order Item").trim().slice(0, 120);
    const productSku = typeof productDoc.sku === "string" ? productDoc.sku.trim().slice(0, 40) : void 0;
    const currency = String(storefrontDoc.currency || "NPR");
    const safeBaseOrigin = resolveCheckoutReturnOrigin(req);
    const returnUrlObj = new URL(
      `/buy/${encodeURIComponent(storeId)}/${encodeURIComponent(productId)}`,
      safeBaseOrigin
    );
    returnUrlObj.searchParams.set("khalti", "return");
    if (selectedVariant) returnUrlObj.searchParams.set("v", selectedVariant);
    if (conversationId) returnUrlObj.searchParams.set("c", conversationId);
    if (channel && channel !== "web") returnUrlObj.searchParams.set("ch", channel);
    const payload = {
      return_url: returnUrlObj.toString(),
      website_url: safeBaseOrigin,
      amount: totalCents,
      purchase_order_id: purchaseOrderId,
      purchase_order_name: selectedVariant ? `${productName} (${selectedVariant})` : productName,
      customer_info: {
        name: customerName,
        phone: customerPhone,
        ...customerEmail && customerEmail.includes("@") ? { email: customerEmail } : {}
      }
    };
    try {
      const resp = await fetch(KHALTI_INITIATE_ENDPOINTS[khaltiCfg.env], {
        method: "POST",
        headers: {
          Authorization: `Key ${khaltiCfg.secretKey}`,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12e3)
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.pidx || !json.payment_url) {
        res.status(resp.status >= 400 && resp.status < 500 ? 400 : 502).json({
          ok: false,
          error: String(json.detail || "") || "Khalti could not initiate this payment. Check your merchant secret key."
        });
        return;
      }
      const paymentUrl = String(json.payment_url);
      if (!isAllowedKhaltiPaymentUrl(paymentUrl)) {
        res.status(502).json({
          ok: false,
          error: "Khalti returned an unexpected payment URL."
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
        expiresAt: Date.now() + 2 * 60 * 60 * 1e3,
        draft: {
          productId,
          productName,
          productSku,
          selectedVariant: selectedVariant || void 0,
          qty,
          unitPrice,
          shippingFee,
          total: totalNum,
          currency,
          deliveryZone,
          customerName,
          customerPhone,
          shippingAddress: deliveryZone === "pickup" ? shippingAddressRaw || "Store Pickup" : shippingAddressRaw,
          conversationId: conversationId || void 0,
          channel
        }
      });
      res.json({
        ok: true,
        pidx: cleanPidx,
        paymentUrl,
        env: khaltiCfg.env,
        total: totalNum,
        purchaseOrderId
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? `Could not reach Khalti payment server: ${err.message}` : "Could not reach Khalti payment server."
      });
    }
  });
  app.post("/api/khalti/verify", async (req, res) => {
    cleanupKhaltiCaches();
    const body = req.body;
    const storeId = typeof body?.storeId === "string" ? body.storeId.trim() : "";
    const pidx = typeof body?.pidx === "string" ? body.pidx.trim().slice(0, 120) : "";
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(storeId) || !pidx) {
      res.status(400).json({ ok: false, verified: false, error: "Missing storeId or Khalti pidx." });
      return;
    }
    const pending = khaltiPendingSessions.get(pidx);
    if (pending && pending.storeId !== storeId) {
      res.status(403).json({
        ok: false,
        verified: false,
        error: "Payment session does not belong to this store."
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
        status: "Completed",
        draft: pending?.draft ?? null
      });
      return;
    }
    const khaltiCfg = getStoreKhalti(storeId);
    if (!khaltiCfg) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: "Khalti gateway credentials are not loaded on the server."
      });
      return;
    }
    const lookup = await verifyKhaltiLookupServerToServer({
      env: khaltiCfg.env,
      secretKey: khaltiCfg.secretKey,
      pidx,
      expectedPaisa: pending?.amountPaisa
    });
    if (!lookup.verified) {
      res.json({
        ok: false,
        verified: false,
        status: lookup.status,
        error: lookup.error || "Khalti payment was not confirmed as Completed.",
        draft: pending?.draft ?? null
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
      expiresAt: Date.now() + 24 * 60 * 60 * 1e3
    });
    res.json({
      ok: true,
      verified: true,
      pidx,
      transactionId: lookup.transactionId,
      totalAmount: verifiedTotal,
      env: khaltiCfg.env,
      status: "Completed",
      draft: pending?.draft ?? null
    });
  });
  app.post("/api/khalti/check-status", async (req, res) => {
    cleanupKhaltiCaches();
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, verified: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const pidx = typeof body?.pidx === "string" ? body.pidx.trim().slice(0, 120) : "";
    const totalNum = Number(body?.total);
    if (!pidx || !Number.isFinite(totalNum) || totalNum <= 0) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: "Valid Khalti pidx and order total are required."
      });
      return;
    }
    const expectedPaisa = Math.round(totalNum * 100);
    const cached = khaltiVerifiedTransactions.get(pidx);
    if (cached && cached.expiresAt > Date.now() && cached.storeId === storeId && Math.abs(cached.totalAmountPaisa - expectedPaisa) <= 1) {
      res.json({
        ok: true,
        verified: true,
        pidx: cached.pidx,
        transactionId: cached.transactionId,
        totalAmount: cached.totalAmount,
        status: "Completed"
      });
      return;
    }
    const khaltiCfg = getStoreKhalti(storeId);
    if (!khaltiCfg) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: "Khalti gateway credentials are not loaded on the server."
      });
      return;
    }
    const lookup = await verifyKhaltiLookupServerToServer({
      env: khaltiCfg.env,
      secretKey: khaltiCfg.secretKey,
      pidx,
      expectedPaisa
    });
    if (!lookup.verified) {
      res.json({
        ok: false,
        verified: false,
        status: lookup.status,
        error: lookup.error || "Payment not confirmed as Completed by Khalti."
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
      expiresAt: Date.now() + 24 * 60 * 60 * 1e3
    });
    res.json({
      ok: true,
      verified: true,
      pidx,
      transactionId: lookup.transactionId,
      totalAmount: lookup.totalAmountPaisa / 100,
      status: "Completed"
    });
  });
  app.post("/api/meta/data-deletion", (req, res) => {
    const appSecret = normalizeSecretEnv(process.env["META_APP_SECRET"], "META_APP_SECRET");
    const signedRequest = typeof req.body?.signed_request === "string" ? req.body.signed_request : "";
    if (!appSecret || !signedRequest.includes(".")) {
      res.status(400).json({ error: "Invalid Meta signed_request payload." });
      return;
    }
    const [encodedSig, payloadPart] = signedRequest.split(".", 2);
    const expectedSig = crypto6.createHmac("sha256", appSecret).update(payloadPart).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const actualBuf = Buffer.from(encodedSig, "utf8");
    const expectedBuf = Buffer.from(expectedSig, "utf8");
    if (actualBuf.length !== expectedBuf.length || !crypto6.timingSafeEqual(actualBuf, expectedBuf)) {
      res.status(403).json({ error: "Invalid signed_request signature." });
      return;
    }
    let metaUserId = "";
    try {
      const padded = payloadPart.replace(/-/g, "+").replace(/_/g, "/");
      const parsed = JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
      metaUserId = typeof parsed.user_id === "string" ? parsed.user_id : "";
    } catch {
      res.status(400).json({ error: "Malformed signed_request JSON." });
      return;
    }
    const confirmationCode = `del_${crypto6.randomBytes(8).toString("hex")}`;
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
      status: "completed",
      requestedAt: (/* @__PURE__ */ new Date()).toISOString(),
      scopeSummary: channelDisconnected ? "Connected Meta channel bindings, webhook queues, and cached OAuth sessions were purged." : "Deletion request logged; no active server-side Meta channel binding matched this user ID.",
      channelDisconnected
    });
    res.json({
      url: `${getAppUrl()}/data-deletion?code=${encodeURIComponent(confirmationCode)}`,
      confirmation_code: confirmationCode
    });
  });
  app.get("/api/meta/data-deletion/:code", (req, res) => {
    const code = typeof req.params.code === "string" ? req.params.code.trim() : "";
    if (!isValidDeletionCode(code)) {
      res.status(400).json({
        ok: false,
        error: "Invalid confirmation code format. Expected format: del_<hex>."
      });
      return;
    }
    const record = getDataDeletionRecord(code);
    if (!record) {
      res.status(404).json({
        ok: false,
        error: "No matching Meta data deletion request was found for that confirmation code."
      });
      return;
    }
    res.json({
      ok: true,
      record
    });
  });
  app.get("/api/channels/webhook-status", async (req, res) => {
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
    const brevoKey = normalizeSecretEnv(process.env["BREVO_API_KEY"], "BREVO_API_KEY");
    const brevoSmtpUser = normalizeSecretEnv(process.env["BREVO_SMTP_USER"], "BREVO_SMTP_USER");
    const emailDeliveryMode = !brevoKey ? "unconfigured" : brevoKey.startsWith("xsmtpsib-") ? brevoSmtpUser ? "brevo_smtp" : "needs_smtp_user" : "brevo_api";
    const verifyTokenConfigured = Boolean(
      normalizeSecretEnv(process.env["META_WEBHOOK_VERIFY_TOKEN"], "META_WEBHOOK_VERIFY_TOKEN")
    );
    const appSecretConfigured = Boolean(
      normalizeSecretEnv(process.env["META_APP_SECRET"], "META_APP_SECRET")
    );
    const appIdConfigured = Boolean(normalizeSecretEnv(process.env["META_APP_ID"], "META_APP_ID"));
    const encryptionKeyConfigured = Boolean(
      normalizeSecretEnv(process.env["META_TOKEN_ENCRYPTION_KEY"], "META_TOKEN_ENCRYPTION_KEY")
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
      whatsappPhoneNumberId: waCreds?.phoneNumberId ?? "",
      whatsappDisplayPhone: waCreds?.displayPhone ?? "",
      whatsappWebhookPath: "/api/webhooks/whatsapp",
      geminiConfigured: Boolean(process.env["GEMINI_API_KEY"]?.trim()),
      emailDeliveryConfigured: Boolean(brevoKey),
      emailDeliveryMode,
      appUrl: getAppUrl(),
      canonicalDomainSource: getCanonicalDomainSource(),
      isHttpsCanonical: getAppUrl().startsWith("https://"),
      trustedOriginCount: getTrustedOrigins().length,
      lastWebhookVerify: globalVerifyDiagnostic,
      connectedStorePage: bound ? { pageId: bound.pageId, pageName: bound.pageName, igUsername: bound.igUsername } : null,
      connectedStorePages: boundPages.map((p) => ({
        pageId: p.pageId,
        pageName: p.pageName,
        igUsername: p.igUsername
      })),
      webhookPath: "/api/webhooks/meta",
      recentEvents: storeRecent.slice(0, 15),
      lastDiagnostic: storeDiagnostic
    });
  });
  app.post("/api/team/send-invite-email", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const recipientEmail = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const recipientName = typeof body?.displayName === "string" && body.displayName.trim() ? body.displayName.trim().slice(0, 80) : recipientEmail.split("@")[0] || "Teammate";
    const storeName = typeof body?.storeName === "string" && body.storeName.trim() ? body.storeName.trim().slice(0, 80) : "our store";
    if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
      res.status(400).json({ error: "Please provide a valid email address." });
      return;
    }
    const inviteUrl = getAppUrl();
    const brevoKey = normalizeSecretEnv(process.env["BREVO_API_KEY"], "BREVO_API_KEY");
    if (!brevoKey) {
      res.json({
        ok: true,
        emailSent: false,
        inviteUrl,
        reason: "Automatic email delivery requires BREVO_API_KEY in Settings \u2192 Secrets. Share the invite link or open your email app below."
      });
      return;
    }
    if (brevoKey.includes("...") || brevoKey.includes("\u2026") || brevoKey.includes("*")) {
      res.json({
        ok: true,
        emailSent: false,
        inviteUrl,
        reason: 'Your BREVO_API_KEY looks like a masked/truncated preview (contains "..." or "*"). In Brevo \u2192 SMTP & API \u2192 API Keys, click "Generate a new API key" and copy the full xkeysib-... key right when the popup appears.'
      });
      return;
    }
    const rawFromEnv = normalizeSecretEnv(process.env["EMAIL_FROM"], "EMAIL_FROM");
    const safeStoreName = storeName.replace(/[<>&"']/g, "");
    const safeRecipientName = recipientName.replace(/[<>&"']/g, "");
    const emailSubject = `You're invited to join ${safeStoreName} on SocialDesk AI`;
    const textBody = [
      `Hi ${recipientName},`,
      "",
      `You have been invited to join ${storeName} as a Salesperson on SocialDesk AI.`,
      "",
      "To accept your invite:",
      `1. Open ${inviteUrl}`,
      `2. Click "Sign in with Google" using this email address: ${recipientEmail}`,
      `3. You will automatically see the ${storeName} shared Inbox and Orders.`
    ].join("\n");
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
    let senderEmail = access.email || "no-reply@brevo.com";
    let senderName = storeName || "SocialDesk AI";
    const isDefaultPlaceholderFrom = !rawFromEnv || rawFromEnv.toLowerCase().includes("no-reply@brevo.com");
    if (!isDefaultPlaceholderFrom) {
      const bracketMatch = rawFromEnv.match(/^(.*?)\s*<([^>]+)>$/);
      if (bracketMatch) {
        senderName = bracketMatch[1].trim().replace(/^["']|["']$/g, "") || senderName;
        senderEmail = bracketMatch[2].trim();
      } else if (rawFromEnv.includes("@")) {
        senderEmail = rawFromEnv;
      }
    }
    try {
      if (brevoKey.startsWith("xsmtpsib-")) {
        const smtpUser = normalizeSecretEnv(process.env["BREVO_SMTP_USER"], "BREVO_SMTP_USER") || access.email || "";
        if (!smtpUser) {
          res.json({
            ok: true,
            emailSent: false,
            inviteUrl,
            reason: "BREVO_API_KEY is a Brevo SMTP key (xsmtpsib-...), which also needs BREVO_SMTP_USER (your @smtp-brevo.com SMTP login) in Secrets, or use a Brevo v3 API key (xkeysib-...) instead."
          });
          return;
        }
        const transporter = nodemailer.createTransport({
          host: "smtp-relay.brevo.com",
          port: 587,
          secure: false,
          auth: {
            user: smtpUser,
            pass: brevoKey
          }
        });
        try {
          const info = await transporter.sendMail({
            from: `"${senderName.replace(/"/g, "")}" <${senderEmail}>`,
            to: recipientEmail,
            replyTo: access.email || senderEmail,
            subject: emailSubject,
            text: textBody,
            html: htmlBody
          });
          res.json({
            ok: true,
            emailSent: true,
            inviteUrl,
            messageId: info.messageId ?? null
          });
          return;
        } catch (smtpErr) {
          const smtpMsg = smtpErr instanceof Error ? smtpErr.message : "Brevo SMTP failed to send email.";
          const isAuthFail = smtpMsg.includes("535") || smtpMsg.toLowerCase().includes("authentication failed");
          res.json({
            ok: true,
            emailSent: false,
            inviteUrl,
            reason: isAuthFail ? "Your BREVO_API_KEY is a Brevo SMTP key (xsmtpsib-...). Add BREVO_SMTP_USER (the @smtp-brevo.com login from Brevo \u2192 SMTP & API \u2192 SMTP) in Secrets, OR replace BREVO_API_KEY with a Brevo v3 API key (starts with xkeysib-)." : smtpMsg
          });
          return;
        }
      }
      if (!brevoKey.startsWith("xkeysib-")) {
        const keyPrefixHint = brevoKey.slice(0, 8);
        res.json({
          ok: true,
          emailSent: false,
          inviteUrl,
          reason: `BREVO_API_KEY starts with "${keyPrefixHint}..." (${brevoKey.length} chars), which is not a Brevo v3 API key (must start with "xkeysib-"). Generate a new API key in Brevo \u2192 SMTP & API \u2192 API Keys and paste it without quotes.`
        });
        return;
      }
      if (isDefaultPlaceholderFrom) {
        try {
          const sendersRes = await fetch("https://api.brevo.com/v3/senders", {
            headers: { "api-key": brevoKey }
          });
          if (sendersRes.ok) {
            const sendersData = await sendersRes.json();
            const verifiedSender = sendersData.senders?.find((s) => s.active && s.email) ?? sendersData.senders?.find((s) => Boolean(s.email));
            if (verifiedSender?.email) {
              senderEmail = verifiedSender.email;
              if (verifiedSender.name) {
                senderName = verifiedSender.name;
              }
            }
          }
        } catch {
        }
      }
      const brevoRes = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "api-key": brevoKey
        },
        body: JSON.stringify({
          sender: { email: senderEmail, name: senderName },
          to: [{ email: recipientEmail, name: recipientName }],
          ...access.email ? { replyTo: { email: access.email, name: senderName } } : {},
          subject: emailSubject,
          textContent: textBody,
          htmlContent: htmlBody
        })
      });
      const brevoData = await brevoRes.json();
      if (!brevoRes.ok) {
        const rawErr = brevoData.message || brevoData.code || "Brevo rejected the invitation email.";
        const isIpBlocked = rawErr.toLowerCase().includes("unrecognised ip") || rawErr.toLowerCase().includes("unrecognized ip") || rawErr.toLowerCase().includes("authorised_ips");
        const friendlyReason = brevoRes.status === 401 ? isIpBlocked ? `${rawErr} \u2014 Tip: Cloud Run server IPs rotate dynamically, so disable "Authorized IPs" in Brevo (https://app.brevo.com/security/authorised_ips \u2192 Deactivate blocking) instead of only adding one IP.` : `Brevo returned 401 (${rawErr}) for your xkeysib-... key (${brevoKey.length} chars). Make sure you copied the full newly-generated key from Brevo \u2192 SMTP & API \u2192 API Keys \u2192 Generate a new API key (not a revoked key or masked preview), then save Secrets and republish if testing the live URL.` : rawErr;
        res.json({
          ok: true,
          emailSent: false,
          inviteUrl,
          reason: friendlyReason
        });
        return;
      }
      res.json({
        ok: true,
        emailSent: true,
        inviteUrl,
        messageId: brevoData.messageId ?? null
      });
    } catch (err) {
      res.json({
        ok: true,
        emailSent: false,
        inviteUrl,
        reason: err instanceof Error ? err.message : "Failed to reach email delivery service."
      });
    }
  });
  app.get("/api/channels/pending-events", async (req, res) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { uid, storeId } = access;
    const storeQueue = pendingWebhookEventsByStore.get(storeId) ?? [];
    const now = Date.now();
    const leased = [];
    for (const ev of storeQueue) {
      if (leased.length >= 20) break;
      if (!ev.leasedUntil || ev.leasedUntil < now || ev.leasedByUid === uid) {
        ev.leasedUntil = now + 1e4;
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
          autoReplyError: ev.autoReplyError
        });
      }
    }
    res.json({ events: leased });
  });
  app.post("/api/channels/trigger-config", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { storeId } = access;
    const toKeywords = (val) => Array.isArray(val) ? val.filter((k) => typeof k === "string") : void 0;
    setStoreTriggerConfig(storeId, {
      enabled: body?.enabled !== false,
      replyMode: body?.replyMode === "public_comment" || body?.replyMode === "both" ? body.replyMode : "private_dm",
      storeId,
      appOrigin: typeof body?.appOrigin === "string" && body.appOrigin.trim() ? body.appOrigin.trim() : getAppUrl(),
      storeName: typeof body?.storeName === "string" ? body.storeName : void 0,
      currency: typeof body?.currency === "string" ? body.currency : void 0,
      shippingFee: typeof body?.shippingFee === "number" ? body.shippingFee : void 0,
      shippingPolicy: typeof body?.shippingPolicy === "string" ? body.shippingPolicy : void 0,
      shopLocation: typeof body?.shopLocation === "string" ? body.shopLocation : void 0,
      keywords: toKeywords(body?.keywords),
      template: typeof body?.template === "string" ? body.template : "",
      priceKeywords: toKeywords(body?.priceKeywords),
      priceTemplate: typeof body?.priceTemplate === "string" ? body.priceTemplate : void 0,
      deliveryKeywords: toKeywords(body?.deliveryKeywords),
      deliveryTemplate: typeof body?.deliveryTemplate === "string" ? body.deliveryTemplate : void 0,
      locationKeywords: toKeywords(body?.locationKeywords),
      locationTemplate: typeof body?.locationTemplate === "string" ? body.locationTemplate : void 0
    });
    if (Array.isArray(body?.products)) {
      setStoreCatalogProducts(storeId, body.products);
    }
    res.json({ ok: true });
  });
  app.post("/api/channels/ack-events", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    if (!body || !Array.isArray(body.ids)) {
      res.status(400).json({ error: "Invalid event acknowledgement payload." });
      return;
    }
    const storeQueue = pendingWebhookEventsByStore.get(access.storeId) ?? [];
    const ackIds = body.ids.filter((id) => typeof id === "string");
    const ackSet = new Set(ackIds);
    for (const id of ackIds) {
      if (id) {
        ackedSyncCommentIds.add(`${access.storeId}:${id}`);
        if (ackedSyncCommentIds.size > 5e3) {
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
  app.post("/api/channels/reset-sync-cache", async (req, res) => {
    const body = req.body;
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
  app.post("/api/channels/send-meta", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { storeId } = access;
    const channel = body?.channel === "instagram" ? "instagram" : "facebook";
    const replyMode = body?.replyMode === "public_comment" ? "public_comment" : body?.replyMode === "both" ? "both" : "private_dm";
    const sourcePageId = typeof body?.sourcePageId === "string" && body.sourcePageId.trim() ? body.sourcePageId.trim() : void 0;
    const pageToken = resolveMetaPageToken(storeId, sourcePageId, channel);
    if (!pageToken) {
      res.json({
        deliveredToMeta: false,
        reason: "No Meta Page connected yet; reply saved in Inbox only."
      });
      return;
    }
    const recipientId = normalizeMetaRecipientId(
      typeof body?.recipientId === "string" ? body.recipientId : ""
    );
    const commentId = typeof body?.commentId === "string" ? body.commentId.trim() : "";
    const hasRecipient = /^[a-zA-Z0-9_.:-]{3,160}$/.test(recipientId);
    const hasComment = /^[a-zA-Z0-9_:-]{3,160}$/.test(commentId);
    const canSendDirectDm = isValidMetaRecipientId(recipientId) && !isSyntheticIgRecipientId(channel, recipientId);
    if (!hasRecipient && !hasComment || typeof body.text !== "string" || !body.text.trim()) {
      res.status(400).json({ error: "Invalid recipientId/commentId or message text." });
      return;
    }
    let safeImageUrl = null;
    if (typeof body.imageUrl === "string" && body.imageUrl.trim()) {
      try {
        const parsed = new URL(body.imageUrl.trim());
        const expectedHost = (req.get("x-forwarded-host") || req.get("host") || "").split(",")[0].trim();
        let appUrlHost = "";
        if (process.env.APP_URL) {
          try {
            appUrlHost = new URL(process.env.APP_URL).host;
          } catch {
            appUrlHost = "";
          }
        }
        if (parsed.protocol === "https:" && parsed.pathname === "/api/pay/qr.png" && (expectedHost && parsed.host === expectedHost || appUrlHost && parsed.host === appUrlHost)) {
          safeImageUrl = parsed.toString();
        }
      } catch {
        safeImageUrl = null;
      }
    }
    try {
      if (replyMode === "public_comment") {
        const targetCommentId = hasComment ? commentId : hasRecipient ? peekSenderCommentId(storeId, channel, recipientId) : void 0;
        if (!targetCommentId) {
          res.status(400).json({
            deliveredToMeta: false,
            error: "No comment ID available for public comment reply."
          });
          return;
        }
        const pubRes = await dispatchMetaPublicCommentReply({
          pageToken,
          channel,
          commentId: targetCommentId,
          text: body.text
        });
        if (!pubRes.ok) {
          recordStoreDiagnostic(
            storeId,
            "error",
            `Public comment reply failed (${channel}): ${pubRes.error}`
          );
          res.status(pubRes.statusCode).json({
            deliveredToMeta: false,
            error: pubRes.error
          });
          return;
        }
        res.json({
          deliveredToMeta: true,
          messageId: pubRes.commentReplyId ?? null,
          usedPublicCommentReply: true
        });
        return;
      }
      if (replyMode === "both") {
        const pageId2 = resolveMetaPageId(storeId, sourcePageId, channel);
        const targetCommentId = hasComment ? commentId : hasRecipient ? peekSenderCommentId(storeId, channel, recipientId) : void 0;
        const missingDmIdMsg = channel === "instagram" ? "No comment ID or Instagram messaging ID available for this commenter yet." : "No comment ID or valid Facebook Messenger ID available for this contact yet.";
        const [dmRes, pubRes] = await Promise.all([
          !targetCommentId && !canSendDirectDm ? Promise.resolve({
            ok: false,
            statusCode: 400,
            errorCode: void 0,
            messageId: null,
            error: missingDmIdMsg
          }) : dispatchMetaGraphMessage({
            pageToken,
            channel,
            pageId: pageId2,
            recipientId: targetCommentId ? void 0 : recipientId,
            commentId: targetCommentId,
            text: body.text,
            imageUrl: targetCommentId ? null : safeImageUrl
          }),
          targetCommentId ? dispatchMetaPublicCommentReply({
            pageToken,
            channel,
            commentId: targetCommentId,
            text: body.text
          }) : Promise.resolve({
            ok: false,
            statusCode: 400,
            commentReplyId: null,
            error: "No comment ID available for public reply."
          })
        ]);
        if (!dmRes.ok && !pubRes.ok) {
          const commentPrivateReplyBlocked = dmRes.errorCode === 10900 || dmRes.errorCode === 10903;
          if (commentPrivateReplyBlocked && hasRecipient) {
            clearSenderCommentId(storeId, channel, recipientId);
          }
          const combinedErr = dmRes.error || pubRes.error || "Meta declined both DM and public comment reply.";
          recordStoreDiagnostic(storeId, "error", `Meta auto-reply failed (${channel}): ${combinedErr}`);
          res.status(dmRes.statusCode).json({
            deliveredToMeta: false,
            errorCode: dmRes.errorCode,
            commentAlreadyReplied: dmRes.errorCode === 10900,
            error: combinedErr
          });
          return;
        }
        const dmCommentAlreadyReplied = dmRes.errorCode === 10900;
        const dmCommentBlocked = dmRes.errorCode === 10900 || dmRes.errorCode === 10903;
        if ((dmRes.ok || dmCommentBlocked) && targetCommentId && hasRecipient) {
          clearSenderCommentId(storeId, channel, recipientId);
        }
        const partialNotice = dmRes.ok && !pubRes.ok ? `Private DM sent, but public comment reply failed: ${pubRes.error}` : !dmRes.ok && pubRes.ok ? `Public comment posted, but Private DM failed: ${dmRes.error}` : void 0;
        res.json({
          deliveredToMeta: true,
          messageId: dmRes.messageId ?? pubRes.commentReplyId ?? null,
          usedCommentPrivateReply: Boolean(dmRes.ok && targetCommentId),
          usedPublicCommentReply: pubRes.ok,
          commentAlreadyReplied: dmCommentAlreadyReplied || void 0,
          partialNotice
        });
        return;
      }
      const pageId = resolveMetaPageId(storeId, sourcePageId, channel);
      const resolvedPendingCommentId = !hasComment && hasRecipient ? peekSenderCommentId(storeId, channel, recipientId) : void 0;
      const effectiveCommentId = hasComment ? commentId : resolvedPendingCommentId;
      let usedCommentPrivateReply = Boolean(effectiveCommentId);
      let commentAlreadyReplied = false;
      if (!effectiveCommentId && !canSendDirectDm) {
        res.status(400).json({
          deliveredToMeta: false,
          error: channel === "instagram" ? "Instagram did not share a direct-message ID for this commenter yet. Ask them to DM your account first, or reply publicly under their comment." : "This Facebook contact does not have a valid Messenger ID yet. Ask them to message your Page first, or reply publicly under their comment."
        });
        return;
      }
      let result = await dispatchMetaGraphMessage({
        pageToken,
        channel,
        pageId,
        recipientId: effectiveCommentId ? void 0 : recipientId,
        commentId: effectiveCommentId,
        text: body.text,
        imageUrl: effectiveCommentId ? null : safeImageUrl
      });
      if (!result.ok && effectiveCommentId && (result.errorCode === 10900 || result.errorCode === 10903)) {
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
              imageUrl: safeImageUrl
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
        recordStoreDiagnostic(storeId, "error", `Meta send failed (${channel}): ${result.error}`);
        res.status(result.statusCode).json({
          deliveredToMeta: false,
          errorCode: result.errorCode,
          commentAlreadyReplied: commentAlreadyReplied || void 0,
          error: result.error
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
        commentAlreadyReplied: commentAlreadyReplied || void 0
      });
    } catch (err) {
      res.status(502).json({
        deliveredToMeta: false,
        error: err instanceof Error ? err.message : "Failed to reach Meta Graph API."
      });
    }
  });
  app.post("/api/channels/send-whatsapp", async (req, res) => {
    const body = req.body;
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
        reason: "WhatsApp Business is not connected yet; reply saved in Inbox only."
      });
      return;
    }
    const rawPhone = typeof body?.recipientPhone === "string" ? body.recipientPhone.trim() : "";
    const digits = rawPhone.replace(/^wa:/i, "").replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 18 || typeof body?.text !== "string" || !body.text.trim()) {
      res.status(400).json({ error: "Invalid WhatsApp phone number or message text." });
      return;
    }
    let safeImageUrl = null;
    if (typeof body.imageUrl === "string" && body.imageUrl.trim()) {
      try {
        const parsed = new URL(body.imageUrl.trim());
        const expectedHost = (req.get("x-forwarded-host") || req.get("host") || "").split(",")[0].trim();
        let appUrlHost = "";
        if (process.env.APP_URL) {
          try {
            appUrlHost = new URL(process.env.APP_URL).host;
          } catch {
            appUrlHost = "";
          }
        }
        if (parsed.protocol === "https:" && parsed.pathname === "/api/pay/qr.png" && (expectedHost && parsed.host === expectedHost || appUrlHost && parsed.host === appUrlHost)) {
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
        imageUrl: safeImageUrl
      });
      if (!result.ok) {
        recordStoreDiagnostic(storeId, "error", `WhatsApp send failed: ${result.error}`);
        res.status(result.statusCode).json({
          deliveredToMeta: false,
          error: result.error
        });
        return;
      }
      res.json({
        deliveredToMeta: true,
        messageId: result.messageId ?? null,
        imageAttached: result.imageAttached ?? false,
        imageNotice: result.imageNotice
      });
    } catch (err) {
      res.status(502).json({
        deliveredToMeta: false,
        error: err instanceof Error ? err.message : "Failed to reach WhatsApp Cloud API."
      });
    }
  });
  app.get("/api/channels/meta-check", async (req, res) => {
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
        error: 'No Meta Page connected yet. Use "Connect Meta Apps" in Store Setup & Channels first.'
      });
      return;
    }
    try {
      const pageUrl = new URL(`${META_GRAPH_BASE_URL}/me`);
      pageUrl.searchParams.set(
        "fields",
        "id,name,instagram_business_account{id,username},connected_instagram_account{id,username}"
      );
      pageUrl.searchParams.set("access_token", pageToken);
      const subsUrl = new URL(`${META_GRAPH_BASE_URL}/me/subscribed_apps`);
      subsUrl.searchParams.set("access_token", pageToken);
      const postsUrl = new URL(`${META_GRAPH_BASE_URL}/me/posts`);
      postsUrl.searchParams.set(
        "fields",
        "id,message,created_time,comments.limit(5){id,message,from,created_time}"
      );
      postsUrl.searchParams.set("limit", "3");
      postsUrl.searchParams.set("access_token", pageToken);
      const appId = normalizeSecretEnv(process.env["META_APP_ID"], "META_APP_ID");
      const appSecret = normalizeSecretEnv(process.env["META_APP_SECRET"], "META_APP_SECRET");
      const debugTokenPromise = appId && appSecret ? (() => {
        const dbgUrl = new URL(`${META_GRAPH_BASE_URL}/debug_token`);
        dbgUrl.searchParams.set("input_token", pageToken);
        dbgUrl.searchParams.set("access_token", `${appId}|${appSecret}`);
        return fetch(dbgUrl.toString()).catch(() => null);
      })() : Promise.resolve(null);
      const [pageRes, subsRes, postsRes, debugRes] = await Promise.all([
        fetch(pageUrl.toString()),
        fetch(subsUrl.toString()),
        fetch(postsUrl.toString()).catch(() => null),
        debugTokenPromise
      ]);
      const pageData = await pageRes.json();
      const subsData = await subsRes.json();
      if (!pageRes.ok || pageData.error) {
        res.json({
          ok: false,
          error: pageData.error?.message || "Meta rejected the connected Page token."
        });
        return;
      }
      const igNode = pageData.instagram_business_account ?? pageData.connected_instagram_account;
      const subscribedApps = Array.isArray(subsData.data) ? subsData.data : [];
      const allSubscribedFields = /* @__PURE__ */ new Set();
      for (const appEntry of subscribedApps) {
        for (const f of appEntry.subscribed_fields ?? []) {
          allSubscribedFields.add(f);
        }
      }
      let grantedScopes = null;
      if (debugRes && debugRes.ok) {
        try {
          const dbgData = await debugRes.json();
          if (Array.isArray(dbgData.data?.scopes)) {
            grantedScopes = dbgData.data.scopes;
          }
        } catch {
        }
      }
      const hasIgAccount = Boolean(igNode?.id);
      const requiredCommentScopes = [
        "pages_messaging",
        "pages_read_engagement",
        "pages_manage_metadata",
        ...hasIgAccount ? ["instagram_manage_messages", "instagram_manage_comments"] : []
      ];
      const missingCommentScopes = grantedScopes ? requiredCommentScopes.filter((s) => !grantedScopes.includes(s)) : [];
      const requiredPostingScopes = [
        "pages_manage_posts",
        ...hasIgAccount ? ["instagram_content_publish"] : []
      ];
      const missingPostingScopes = grantedScopes ? requiredPostingScopes.filter((s) => !grantedScopes.includes(s)) : [];
      const recentComments = [];
      let commentsError = null;
      let igCommentsError = null;
      if (postsRes) {
        try {
          const postsData = await postsRes.json();
          if (!postsRes.ok || postsData.error) {
            commentsError = postsData.error?.message || "Could not read Page posts/comments (requires pages_read_engagement permission).";
          } else {
            for (const post of postsData.data ?? []) {
              const postSnippet = (post.message || "Page Post").trim().slice(0, 70);
              for (const c of post.comments?.data ?? []) {
                if (!c.id) continue;
                const fromId = c.from?.id || "";
                const isFromPage = Boolean(fromId && pageData.id && fromId === pageData.id);
                recentComments.push({
                  commentId: c.id,
                  channel: "facebook",
                  postId: post.id || "",
                  postSnippet,
                  message: (c.message || "").trim().slice(0, 200) || "(no text)",
                  fromId,
                  fromName: c.from?.name || (isFromPage ? pageData.name || "Page" : "Facebook User"),
                  createdTime: c.created_time || "",
                  isFromPage
                });
              }
            }
          }
        } catch {
          commentsError = "Failed to parse recent Facebook Page comments.";
        }
      }
      if (igNode?.id) {
        try {
          const igMediaUrl = new URL(
            `${META_GRAPH_BASE_URL}/${encodeURIComponent(igNode.id)}/media`
          );
          igMediaUrl.searchParams.set(
            "fields",
            "id,caption,timestamp,comments.limit(5){id,text,username,timestamp,replies.limit(5){id,text,username,timestamp}}"
          );
          igMediaUrl.searchParams.set("limit", "5");
          igMediaUrl.searchParams.set("access_token", pageToken);
          const igMediaRes = await fetch(igMediaUrl.toString());
          const igMediaData = await igMediaRes.json();
          if (!igMediaRes.ok || igMediaData.error) {
            igCommentsError = igMediaData.error?.message || "Could not read Instagram comments (requires instagram_manage_comments permission).";
          } else {
            const igSelfHandle = (igNode.username || "").replace(/^@/, "").toLowerCase();
            for (const media of igMediaData.data ?? []) {
              const postSnippet = (media.caption || "Instagram Post").trim().slice(0, 70);
              for (const c of media.comments?.data ?? []) {
                const items = [c, ...c.replies?.data ?? []];
                for (const item of items) {
                  if (!item.id) continue;
                  const uname = (item.username || "").replace(/^@/, "").trim();
                  const isFromPage = Boolean(igSelfHandle && uname.toLowerCase() === igSelfHandle);
                  recentComments.push({
                    commentId: item.id,
                    channel: "instagram",
                    postId: media.id || "",
                    postSnippet: `[IG] ${postSnippet}`,
                    message: (item.text || "").trim().slice(0, 200) || "(no text)",
                    fromId: uname ? `ig_${uname}` : item.id,
                    fromName: uname ? `@${uname}` : "Instagram User",
                    createdTime: item.timestamp || "",
                    isFromPage
                  });
                }
              }
            }
          }
        } catch {
          igCommentsError = "Failed to inspect recent Instagram comments.";
        }
      }
      res.json({
        ok: true,
        pageId: pageData.id ?? "",
        pageName: pageData.name ?? "Connected Page",
        igAccountId: igNode?.id ?? "",
        igUsername: igNode?.username ? `@${igNode.username.replace(/^@/, "")}` : "",
        subscribedApps,
        feedSubscribed: allSubscribedFields.has("feed"),
        messagesSubscribed: allSubscribedFields.has("messages"),
        grantedScopes,
        missingCommentScopes,
        missingPostingScopes,
        recentComments: recentComments.slice(0, 12),
        commentsError,
        igCommentsError,
        subsError: subsData.error?.message ?? null
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "Failed to query Meta Graph API."
      });
    }
  });
  app.post("/api/channels/test-fb-comment", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const commentId = typeof body?.commentId === "string" ? body.commentId.trim() : "";
    const replyText = typeof body?.text === "string" && body.text.trim() ? body.text.trim().slice(0, 1e3) : "Hi! Thanks for commenting \u2014 this is a test Private Reply from our store inbox.";
    if (!/^[a-zA-Z0-9_:-]{3,160}$/.test(commentId)) {
      res.status(400).json({ ok: false, error: "Please select or enter a valid Facebook comment_id." });
      return;
    }
    const pageToken = resolveMetaPageToken(storeId);
    if (!pageToken) {
      res.status(400).json({
        ok: false,
        error: "No active Facebook Page token on this server. Reconnect your Page first."
      });
      return;
    }
    try {
      const pageId = resolveMetaPageId(storeId);
      const dmRes = await dispatchMetaGraphMessage({
        pageToken,
        channel: "facebook",
        pageId,
        commentId,
        text: replyText
      });
      if (!dmRes.ok) {
        recordStoreDiagnostic(
          storeId,
          "error",
          `Test FB Private Reply failed for ${commentId}: ${dmRes.error}`
        );
        res.status(dmRes.statusCode).json({
          ok: false,
          deliveredToMeta: false,
          error: dmRes.error
        });
        return;
      }
      recordStoreDiagnostic(
        storeId,
        "ok",
        `Test FB Private Reply delivered to comment ${commentId}.`
      );
      res.json({
        ok: true,
        deliveredToMeta: true,
        messageId: dmRes.messageId ?? null
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        deliveredToMeta: false,
        error: err instanceof Error ? err.message : "Failed to call Meta Graph API."
      });
    }
  });
  app.post("/api/channels/subscribe-page", async (req, res) => {
    const body = req.body;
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
          error: results[0]?.error || "Meta rejected Page subscription request."
        });
        return;
      }
      res.json({ ok: true });
      return;
    }
    const pageToken = resolveMetaPageToken(storeId);
    if (!pageToken) {
      res.status(400).json({ error: "No Meta Page connected yet." });
      return;
    }
    const result = await subscribePageToMetaWebhooks(pageToken);
    if (!result.ok) {
      res.status(502).json({
        ok: false,
        error: result.error || "Meta rejected Page subscription request."
      });
      return;
    }
    res.json({ ok: true });
  });
  app.post("/api/channels/sync-comments", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const force = body?.force === true;
    const boundPages = getStoreConnectedPages(storeId);
    const fallbackToken = resolveMetaPageToken(storeId);
    const pagesToSync = boundPages.length > 0 ? boundPages : fallbackToken ? [
      {
        pageId: resolveMetaPageId(storeId) || "",
        pageName: "Facebook Page",
        pageAccessToken: fallbackToken,
        igAccountId: "",
        igUsername: ""
      }
    ] : [];
    if (pagesToSync.length === 0) {
      res.json({ ok: true, skipped: true, tokenMissing: true, events: [] });
      return;
    }
    try {
      const syncedEvents = [];
      const seenCommentIds = /* @__PURE__ */ new Set();
      const errors = [];
      const igMissingPages = [];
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
        let pageId = (boundPage.pageId || "").trim();
        let pageName = (boundPage.pageName || pageId || "Facebook Page").trim();
        let igAccountId = (boundPage.igAccountId || "").trim();
        let igUsername = (boundPage.igUsername || "").replace(/^@/, "").trim();
        const igUsernameLower = () => igUsername.toLowerCase();
        if (!pageId || !igAccountId || !igUsername) {
          try {
            const meUrl = new URL(`${META_GRAPH_BASE_URL}/me`);
            meUrl.searchParams.set(
              "fields",
              "id,name,instagram_business_account{id,username},connected_instagram_account{id,username}"
            );
            meUrl.searchParams.set("access_token", pageToken);
            const meRes = await fetch(meUrl.toString());
            if (meRes.ok) {
              const meData = await meRes.json();
              const igNode = meData.instagram_business_account ?? meData.connected_instagram_account;
              const nextPageId = pageId || meData.id || "";
              const nextPageName = pageName || meData.name || "Facebook Page";
              const nextIgAccountId = igAccountId || igNode?.id || "";
              const nextIgUsername = igUsername || cleanIgUsername(igNode?.username);
              const discoveredNewInfo = nextPageId && nextPageId !== boundPage.pageId || nextIgAccountId && nextIgAccountId !== boundPage.igAccountId || nextIgUsername && `@${nextIgUsername}` !== boundPage.igUsername;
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
                  igUsername: igUsername ? `@${igUsername.slice(0, 75)}` : boundPage.igUsername
                });
              }
            }
          } catch {
          }
        }
        if (pageId) {
          const fetchPageEdge = async (edge, useStreamFilter) => {
            const edgeUrl = new URL(
              `${META_GRAPH_BASE_URL}/${encodeURIComponent(pageId)}/${edge}`
            );
            const commentFields = edge === "videos" || !useStreamFilter ? "comments.limit(30){id,message,attachment,from{id,name},created_time,comments.limit(15){id,message,attachment,from{id,name},created_time}}" : "comments.filter(stream).order(reverse_chronological).limit(30){id,message,attachment,from{id,name},created_time}";
            edgeUrl.searchParams.set(
              "fields",
              edge === "videos" ? `id,description,created_time,${commentFields}` : `id,message,created_time,${commentFields}`
            );
            edgeUrl.searchParams.set("limit", edge === "videos" ? "10" : "20");
            edgeUrl.searchParams.set("access_token", pageToken);
            const resp = await fetch(edgeUrl.toString());
            const json = await resp.json();
            return {
              ok: resp.ok && !json.error,
              data: json.data ?? [],
              error: json.error?.message
            };
          };
          const [feedStream, postsStream, publishedStream, videosRes] = await Promise.all([
            fetchPageEdge("feed", true).catch(() => ({
              ok: false,
              data: [],
              error: "Network error fetching feed"
            })),
            fetchPageEdge("posts", true).catch(() => ({
              ok: false,
              data: [],
              error: "Network error fetching posts"
            })),
            fetchPageEdge("published_posts", true).catch(() => ({
              ok: false,
              data: [],
              error: "Network error fetching published_posts"
            })),
            fetchPageEdge("videos", false).catch(() => ({
              ok: false,
              data: [],
              error: "Network error fetching videos"
            }))
          ]);
          const streamReturnedComments = [
            ...feedStream.data,
            ...postsStream.data,
            ...publishedStream.data
          ].some((p) => (p.comments?.data?.length ?? 0) > 0);
          let fallbackPosts = [];
          let fallbackPostsOk = false;
          if (!streamReturnedComments) {
            const [feedBasic, postsBasic] = await Promise.all([
              fetchPageEdge("feed", false).catch(() => ({
                ok: false,
                data: [],
                error: void 0
              })),
              fetchPageEdge("posts", false).catch(() => ({
                ok: false,
                data: [],
                error: void 0
              }))
            ]);
            fallbackPostsOk = feedBasic.ok || postsBasic.ok;
            fallbackPosts = [...feedBasic.data, ...postsBasic.data];
          }
          const anyEdgeOk = feedStream.ok || postsStream.ok || publishedStream.ok || videosRes.ok || fallbackPostsOk;
          if (!anyEdgeOk) {
            const errMsg = feedStream.error || postsStream.error || publishedStream.error || "Could not read Facebook Page comments (check pages_read_engagement / pages_read_user_content permissions).";
            errors.push(`${pageName}: ${errMsg}`);
          } else {
            const postsById = /* @__PURE__ */ new Map();
            const allEdgePosts = [
              ...feedStream.data,
              ...postsStream.data,
              ...publishedStream.data,
              ...videosRes.data,
              ...fallbackPosts
            ];
            for (const p of allEdgePosts) {
              if (!p.id) continue;
              const prev = postsById.get(p.id);
              if (!prev || (p.comments?.data?.length ?? 0) > (prev.comments?.data?.length ?? 0)) {
                postsById.set(p.id, p);
              }
            }
            const postsNeedingDirectComments = Array.from(postsById.values()).filter((p) => p.id && (p.comments?.data?.length ?? 0) === 0).slice(0, 8);
            if (postsNeedingDirectComments.length > 0) {
              await Promise.all(
                postsNeedingDirectComments.map(async (p) => {
                  if (!p.id) return;
                  try {
                    const buildDirectUrl = (withOrder) => {
                      const directUrl = new URL(
                        `${META_GRAPH_BASE_URL}/${encodeURIComponent(p.id)}/comments`
                      );
                      directUrl.searchParams.set(
                        "fields",
                        "id,message,attachment,from{id,name},created_time,comments.limit(15){id,message,attachment,from{id,name},created_time}"
                      );
                      if (withOrder) {
                        directUrl.searchParams.set("order", "reverse_chronological");
                      }
                      directUrl.searchParams.set("limit", "30");
                      directUrl.searchParams.set("access_token", pageToken);
                      return directUrl.toString();
                    };
                    let dRes = await fetch(buildDirectUrl(true));
                    if (!dRes.ok) {
                      dRes = await fetch(buildDirectUrl(false));
                    }
                    if (dRes.ok) {
                      const dJson = await dRes.json();
                      if (Array.isArray(dJson.data) && dJson.data.length > 0) {
                        p.comments = { data: dJson.data };
                      }
                    }
                  } catch {
                  }
                })
              );
            }
            const flatComments = [];
            for (const post of postsById.values()) {
              const pId = post.id || "";
              const pCaption = (post.message || post.description || "").trim().slice(0, 600);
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
              let fromId = c.from?.id || "";
              let fromName = c.from?.name?.trim() || "";
              if (fromId && fromId === pageId) {
                fbSelfCommentsSkipped += 1;
                continue;
              }
              const rawMsg = (c.message || "").trim();
              const commentText = rawMsg || (c.attachment ? `[Comment ${c.attachment.type || "media"}]` : "");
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
                  cUrl.searchParams.set("fields", "from{id,name}");
                  cUrl.searchParams.set("access_token", pageToken);
                  const cRes = await fetch(cUrl.toString());
                  if (cRes.ok) {
                    const cJson = await cRes.json();
                    fromId = fromId || cJson.from?.id || "";
                    fromName = fromName || cJson.from?.name?.trim() || "";
                  }
                } catch {
                }
              }
              if (fromId && fromId === pageId) {
                fbSelfCommentsSkipped += 1;
                continue;
              }
              const senderId = fromId || c.id;
              let senderName = fromName.slice(0, 90);
              if (!senderName && fromId) {
                senderName = await lookupMetaSenderName(fromId, "facebook", pageId, c.id);
              }
              if (!senderName) {
                senderName = `Facebook Shopper (${senderId.slice(-4)})`;
              }
              rememberSenderCommentId(storeId, "facebook", senderId, c.id);
              syncedEvents.push({
                id: rawEventId,
                storeId,
                channel: "facebook",
                sourceType: "comment",
                sourcePageId: pageId,
                sourcePageName: pageName,
                commentId: c.id,
                postId: entry.postId || void 0,
                postCaption: entry.postCaption ? entry.postCaption.slice(0, 400) : void 0,
                senderId,
                senderName,
                text: commentText.slice(0, 1800),
                receivedAt: c.created_time || (/* @__PURE__ */ new Date()).toISOString(),
                autoReplied: false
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
              pageToken
            });
            const igHandle = igUsername ? `@${igUsername}` : "";
            if (!igResult.ok) {
              errors.push(
                `${igHandle || pageName} (IG): ${igResult.error || "Could not read Instagram comments (reconnect Meta to grant instagram_manage_comments)."}`
              );
            } else {
              for (const media of igResult.mediaItems) {
                const mId = (media.id || "").trim();
                const mCaption = (media.caption || "").trim().slice(0, 600);
                if (mId && mCaption) rememberMetaPostCaption(mId, mCaption);
              }
              let igDirectLookupCount = 0;
              for (const entry of igResult.flatComments) {
                const c = entry.comment;
                if (!c.id || seenCommentIds.has(`ig:${c.id}`)) continue;
                seenCommentIds.add(`ig:${c.id}`);
                igChecked += 1;
                let fromId = c.from?.id || "";
                let uname = cleanIgUsername(c.from?.username || c.username);
                if (!fromId && !uname && igDirectLookupCount < 25) {
                  igDirectLookupCount += 1;
                  try {
                    const cUrl = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(c.id)}`);
                    cUrl.searchParams.set("fields", "username,from{id,username}");
                    cUrl.searchParams.set("access_token", pageToken);
                    let cRes = await fetch(cUrl.toString());
                    if (!cRes.ok) {
                      const fallbackUrl = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(c.id)}`);
                      fallbackUrl.searchParams.set("fields", "username");
                      fallbackUrl.searchParams.set("access_token", pageToken);
                      cRes = await fetch(fallbackUrl.toString());
                    }
                    if (cRes.ok) {
                      const cJson = await cRes.json();
                      fromId = fromId || cJson.from?.id || "";
                      uname = uname || cleanIgUsername(cJson.from?.username || cJson.username);
                    }
                  } catch {
                  }
                }
                if (isSelfInstagramComment({
                  fromId,
                  username: uname,
                  igAccountId,
                  igUsername
                })) {
                  igSelfCommentsSkipped += 1;
                  continue;
                }
                const commentText = (c.text || c.message || "").trim();
                if (!commentText) continue;
                const rawEventId = `cmt-${c.id}`;
                const dedupKey = `${storeId}:${rawEventId}`;
                if (!force && ackedSyncCommentIds.has(dedupKey)) {
                  continue;
                }
                const { senderId, senderName } = buildInstagramCommentIdentity({
                  commentId: c.id,
                  fromId,
                  username: uname
                });
                rememberSenderCommentId(storeId, "instagram", senderId, c.id);
                syncedEvents.push({
                  id: rawEventId,
                  storeId,
                  channel: "instagram",
                  sourceType: "comment",
                  sourcePageId: pageId || void 0,
                  sourcePageName: pageName || void 0,
                  sourceIgUsername: igHandle || void 0,
                  commentId: c.id,
                  postId: entry.mediaId || void 0,
                  postCaption: entry.mediaCaption ? entry.mediaCaption.slice(0, 400) : void 0,
                  senderId,
                  senderName,
                  text: commentText.slice(0, 1800),
                  receivedAt: c.timestamp || c.created_time || (/* @__PURE__ */ new Date()).toISOString(),
                  autoReplied: false
                });
              }
            }
          } catch (err) {
            const label = igUsername ? `@${igUsername}` : pageName;
            errors.push(
              `${label} (IG): ${err instanceof Error ? err.message : "Network error reading IG comments."}`
            );
          }
        }
        if (pageId) {
          const dmPlatforms = igAccountId ? ["messenger", "instagram"] : ["messenger"];
          const dmResults = await Promise.all(
            dmPlatforms.map(
              (platform) => fetchMetaConversationsMessages({
                graphBaseUrl: META_GRAPH_BASE_URL,
                pageId,
                pageToken,
                platform,
                igAccountId,
                igUsername
              }).then((r) => ({ platform, ...r }))
            )
          );
          for (const dmRes of dmResults) {
            if (!dmRes.ok) {
              if (dmRes.platform === "messenger" && dmRes.error) {
                errors.push(`${pageName} (Messenger): ${dmRes.error}`);
              }
              continue;
            }
            if (dmRes.platform === "instagram") {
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
                sourceType: "dm",
                sourcePageId: pageId,
                sourcePageName: pageName,
                sourceIgUsername: dm.channel === "instagram" && igUsername ? `@${igUsername}` : void 0,
                senderId: dm.senderId,
                senderName: dm.senderName,
                text: dm.text,
                receivedAt: dm.receivedAt
              });
            }
          }
        }
      }
      const igNotice = igAccountsLinked === 0 && pagesToSync.length > 0 ? `No Instagram Professional (Business/Creator) account was found linked to ${igMissingPages.join(", ") || "your connected Facebook Page"}. Link your Instagram account to that Facebook Page in Meta Page Settings \u2192 Linked Accounts and reconnect Meta Apps.` : void 0;
      const fbSyncedCount = syncedEvents.filter(
        (e) => e.channel === "facebook" && e.sourceType !== "dm"
      ).length;
      const igSyncedCount = syncedEvents.filter(
        (e) => e.channel === "instagram" && e.sourceType !== "dm"
      ).length;
      const fbDmsSynced = syncedEvents.filter(
        (e) => e.channel === "facebook" && e.sourceType === "dm"
      ).length;
      const igDmsSynced = syncedEvents.filter(
        (e) => e.channel === "instagram" && e.sourceType === "dm"
      ).length;
      if (syncedEvents.length > 0 || force) {
        recordStoreDiagnostic(
          storeId,
          errors.length > 0 && syncedEvents.length === 0 ? "error" : "ok",
          `Sync across ${pagesToSync.length} Page${pagesToSync.length === 1 ? "" : "s"} (${igAccountsLinked} IG linked) checked ${fbDmsChecked} FB DMs, ${igDmsChecked} IG DMs, ${fbChecked} FB comments & ${igChecked} IG comments; ${syncedEvents.length} ready for Inbox${errors.length > 0 ? ` (${errors[0]})` : ""}.`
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
        ...igNotice ? { igNotice } : {},
        errors
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "Failed to sync Meta Page comments."
      });
    }
  });
  app.post("/api/channels/sync-catalog", async (req, res) => {
    const body = req.body;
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
        error: "Connect your Facebook/Instagram Page first (or use Import CSV below to bulk upload products)."
      });
      return;
    }
    try {
      const catsUrl = new URL(`${META_GRAPH_BASE_URL}/me/product_catalogs`);
      catsUrl.searchParams.set("fields", "id,name");
      catsUrl.searchParams.set("access_token", pageToken);
      const catsRes = await fetch(catsUrl.toString());
      const catsData = await catsRes.json();
      if (!catsRes.ok || catsData.error) {
        res.status(502).json({
          ok: false,
          error: catsData.error?.message || "Could not read Meta Commerce Catalogs for this Page. Ensure catalog_management permission is granted."
        });
        return;
      }
      const catalog = catsData.data?.[0];
      if (!catalog?.id) {
        res.status(404).json({
          ok: false,
          error: "No Meta Commerce Catalog is linked to this Facebook Page yet. You can import products via CSV below."
        });
        return;
      }
      const itemsUrl = new URL(
        `${META_GRAPH_BASE_URL}/${encodeURIComponent(catalog.id)}/products`
      );
      itemsUrl.searchParams.set(
        "fields",
        "id,retailer_id,name,description,price,availability,inventory"
      );
      itemsUrl.searchParams.set("limit", "60");
      itemsUrl.searchParams.set("access_token", pageToken);
      const itemsRes = await fetch(itemsUrl.toString());
      const itemsData = await itemsRes.json();
      if (!itemsRes.ok || itemsData.error) {
        res.status(502).json({
          ok: false,
          error: itemsData.error?.message || "Failed to read products from Meta Catalog."
        });
        return;
      }
      const normalizedProducts = (itemsData.data ?? []).map((item, idx) => {
        const inStock = (item.availability || "").toLowerCase() !== "out of stock";
        const stock = typeof item.inventory === "number" && Number.isFinite(item.inventory) ? Math.max(0, Math.round(item.inventory)) : inStock ? 15 : 0;
        return {
          sku: String(item.retailer_id || item.id || `META-${idx + 1}`).slice(0, 40),
          name: String(item.name || "Meta Catalog Item").slice(0, 120),
          price: parseMetaCatalogPrice(item.price),
          stock,
          variants: [],
          description: String(item.description || "").slice(0, 500),
          active: inStock && stock > 0
        };
      });
      res.json({
        ok: true,
        catalogName: catalog.name || "Meta Commerce Catalog",
        products: normalizedProducts
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "Meta Catalog sync failed."
      });
    }
  });
  app.get("/api/channels/temp-media/:token", (req, res) => {
    const token = typeof req.params.token === "string" ? req.params.token.trim() : "";
    const entry = tempSocialMediaStore.get(token);
    if (!entry || entry.expiresAt <= Date.now()) {
      tempSocialMediaStore.delete(token);
      res.status(404).send("Media expired");
      return;
    }
    res.setHeader("Content-Type", entry.mime);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(entry.buf);
  });
  app.get("/api/channels/meta/page-posts", async (req, res) => {
    const access = await verifyStoreAccess(req, req.query.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const connectedPagesList = getStoreConnectedPages(storeId);
    const fallbackToken = resolveMetaPageToken(storeId);
    const fallbackPageId = resolveMetaPageId(storeId) || "";
    const targetPages = connectedPagesList.length > 0 ? connectedPagesList : fallbackToken ? [
      {
        pageId: fallbackPageId,
        pageName: "Facebook Page",
        pageAccessToken: fallbackToken,
        igAccountId: "",
        igUsername: ""
      }
    ] : [];
    if (targetPages.length === 0) {
      res.status(400).json({
        ok: false,
        needsReconnect: true,
        error: "Meta Page access token is not active on this server. Connect your Facebook Page in Store Settings \u2192 Social Channels first."
      });
      return;
    }
    try {
      const allPosts = [];
      const seenIds = /* @__PURE__ */ new Set();
      const errors = [];
      await Promise.all(
        targetPages.slice(0, 4).map(async (page) => {
          const token = page.pageAccessToken;
          let pageId = String(page.pageId || "").trim();
          let pageName = String(page.pageName || pageId || "Facebook Page").trim();
          if (!token) return;
          if (!pageId) {
            try {
              const meUrl = new URL(`${META_GRAPH_BASE_URL}/me`);
              meUrl.searchParams.set("fields", "id,name");
              meUrl.searchParams.set("access_token", token);
              const meRes = await fetch(meUrl.toString());
              const meData = await meRes.json();
              if (meRes.ok && meData.id) {
                pageId = meData.id;
                pageName = pageName || meData.name || "Facebook Page";
              }
            } catch {
            }
          }
          if (!pageId) return;
          const fetchEdge = async (edge) => {
            const url = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(pageId)}/${edge}`);
            url.searchParams.set(
              "fields",
              "id,message,full_picture,attachments{media{image{src}},subattachments{media{image{src}}}},created_time,permalink_url"
            );
            url.searchParams.set("limit", "15");
            url.searchParams.set("access_token", token);
            const r = await fetch(url.toString());
            const j = await r.json();
            return { ok: r.ok && !j.error, data: j.data ?? [], error: j.error?.message };
          };
          let edgeRes = await fetchEdge("published_posts");
          if (!edgeRes.ok || edgeRes.data.length === 0) {
            const fallbackEdge = await fetchEdge("posts");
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
            const id = String(raw.id || "").trim();
            if (!id || seenIds.has(id)) continue;
            const att0 = raw.attachments?.data?.[0];
            const sub0 = att0?.subattachments?.data?.[0];
            const candidate = att0?.media?.image?.src || sub0?.media?.image?.src || raw.full_picture || "";
            const cleanImg = typeof candidate === "string" && candidate.startsWith("https://") ? candidate.slice(0, 1500) : "";
            if (!cleanImg) continue;
            seenIds.add(id);
            allPosts.push({
              id,
              pageId,
              pageName,
              message: String(raw.message || "").trim().slice(0, 240),
              imageUrl: cleanImg,
              createdTime: String(raw.created_time || ""),
              permalinkUrl: typeof raw.permalink_url === "string" && raw.permalink_url.startsWith("https://") ? raw.permalink_url : ""
            });
          }
        })
      );
      allPosts.sort((a, b) => (b.createdTime || "").localeCompare(a.createdTime || ""));
      if (allPosts.length === 0 && errors.length > 0) {
        res.status(502).json({
          ok: false,
          error: errors[0] || "Could not load Facebook Page posts."
        });
        return;
      }
      res.json({ ok: true, posts: allPosts.slice(0, 24) });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "Failed to load Facebook Page posts."
      });
    }
  });
  app.post("/api/channels/post-social", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const connectedPagesList = getStoreConnectedPages(storeId);
    const fallbackToken = resolveMetaPageToken(storeId);
    const fallbackPageId = resolveMetaPageId(storeId) || "";
    const targetPages = connectedPagesList.length > 0 ? connectedPagesList : fallbackToken ? [
      {
        pageId: fallbackPageId,
        pageName: "Facebook Page",
        pageAccessToken: fallbackToken,
        igAccountId: "",
        igUsername: ""
      }
    ] : [];
    if (targetPages.length === 0) {
      res.status(400).json({
        ok: false,
        needsReconnect: true,
        error: "Meta Page access token is not active on this server. Open Store Setup & Channels and click Connect / Reconnect Page."
      });
      return;
    }
    const rawTarget = typeof body?.target === "string" ? body.target : "facebook";
    const target = rawTarget === "instagram" || rawTarget === "both" ? rawTarget : "facebook";
    const hasExplicitSelection = Array.isArray(body?.targetPageIds) || Array.isArray(body?.targetIgAccountIds);
    const requestedFbPageIds = new Set(
      Array.isArray(body?.targetPageIds) ? body.targetPageIds.filter((v) => typeof v === "string" && Boolean(v.trim())).map((v) => v.trim()) : []
    );
    const requestedIgTargets = new Set(
      Array.isArray(body?.targetIgAccountIds) ? body.targetIgAccountIds.filter((v) => typeof v === "string" && Boolean(v.trim())).map((v) => v.trim().toLowerCase()) : []
    );
    if (hasExplicitSelection && requestedFbPageIds.size === 0 && requestedIgTargets.size === 0) {
      res.status(400).json({
        ok: false,
        error: "Select at least one Facebook Page or Instagram account to publish to."
      });
      return;
    }
    const cleanHook = typeof body?.hook === "string" ? body.hook.trim().slice(0, 200) : "";
    const cleanSku = typeof body?.sku === "string" ? body.sku.trim().slice(0, 60) : "";
    const cleanName = typeof body?.name === "string" ? body.name.trim().slice(0, 140) : "";
    const cleanPrice = typeof body?.priceFormatted === "string" ? body.priceFormatted.trim().slice(0, 40) : "";
    const cleanDesc = typeof body?.description === "string" ? body.description.trim().slice(0, 800) : "";
    const cleanVariants = Array.isArray(body?.variants) ? body.variants.filter((v) => typeof v === "string" && Boolean(v.trim())).slice(0, 10) : [];
    const stockNum = typeof body?.stock === "number" && Number.isFinite(body.stock) ? Math.max(0, Math.round(body.stock)) : null;
    let message = typeof body?.message === "string" ? body.message.trim().slice(0, 2200) : "";
    if (!message && cleanName) {
      const lines = [];
      if (cleanHook) lines.push(cleanHook, "");
      lines.push(`${cleanName}${cleanSku ? ` (SKU: ${cleanSku})` : ""}`);
      if (cleanPrice || stockNum !== null) {
        const metaParts = [];
        if (cleanPrice) metaParts.push(`Price: ${cleanPrice}`);
        if (stockNum !== null) metaParts.push(`Stock: ${stockNum} available`);
        lines.push(metaParts.join(" \xB7 "));
      }
      if (cleanVariants.length > 0) {
        lines.push(`Options: ${cleanVariants.join(", ")}`);
      }
      if (cleanDesc) {
        lines.push("", cleanDesc);
      }
      lines.push("", 'Comment "pp" or message us directly to order!');
      message = lines.join("\n").trim();
    }
    if (!message) {
      res.status(400).json({ ok: false, error: "Post message cannot be empty." });
      return;
    }
    let safeImageUrl = "";
    if (typeof body?.imageUrl === "string" && body.imageUrl.trim()) {
      try {
        const parsed = new URL(body.imageUrl.trim());
        if (parsed.protocol === "https:" || parsed.protocol === "http:") {
          safeImageUrl = parsed.toString().slice(0, 1e3);
        }
      } catch {
        res.status(400).json({
          ok: false,
          error: "Product Image URL must be a valid https:// image link."
        });
        return;
      }
    }
    let uploadedImage = null;
    let verifiedExternalImageUrl = "";
    if (typeof body?.imageDataUrl === "string" && body.imageDataUrl.trim()) {
      const match = body.imageDataUrl.trim().match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        res.status(400).json({
          ok: false,
          error: "Unsupported image format. Please upload a PNG, JPG, WEBP, or GIF image."
        });
        return;
      }
      const mime = match[1] === "image/jpg" ? "image/jpeg" : match[1];
      const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : mime === "image/gif" ? "gif" : "jpg";
      const buf = Buffer.from(match[2], "base64");
      if (buf.length === 0 || buf.length > 6 * 1024 * 1024) {
        res.status(400).json({ ok: false, error: "Uploaded image must be under 6 MB." });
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
              buf: fs4.readFileSync(mediaFile.path),
              mime: mediaFile.mime,
              ext: mediaMatch[2]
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
      }
    }
    const formatMetaPublishError = async (platform, tokenForDebug, errObj, fallback) => {
      const rawMsg = errObj?.message || fallback;
      const code = errObj?.code;
      const lower = rawMsg.toLowerCase();
      if (code === 200 || code === 10 || lower.includes("pages_manage_posts") || lower.includes("instagram_content_publish") || lower.includes("requires permission") || lower.includes("permission")) {
        let grantedHint = "";
        const appId = normalizeSecretEnv(process.env["META_APP_ID"], "META_APP_ID");
        const appSecret = normalizeSecretEnv(process.env["META_APP_SECRET"], "META_APP_SECRET");
        if (appId && appSecret) {
          try {
            const dbgUrl = new URL(`${META_GRAPH_BASE_URL}/debug_token`);
            dbgUrl.searchParams.set("input_token", tokenForDebug);
            dbgUrl.searchParams.set("access_token", `${appId}|${appSecret}`);
            const dbgRes = await fetch(dbgUrl.toString());
            if (dbgRes.ok) {
              const dbg = await dbgRes.json();
              const scopes = dbg.data?.scopes;
              if (Array.isArray(scopes) && scopes.length > 0) {
                grantedHint = ` Current token permissions: [${scopes.join(", ")}].`;
              }
            }
          } catch {
          }
        }
        return `${platform} denied publishing: ${rawMsg}.${grantedHint} In Store Setup & Channels, reconnect Meta and accept the ${platform} publishing permission.`;
      }
      return `${platform} error${code ? ` (#${code})` : ""}: ${rawMsg}`;
    };
    try {
      const fbPostIds = [];
      const igPostIds = [];
      const fbErrors = [];
      const igErrors = [];
      let anyFbOk = false;
      let anyIgOk = false;
      const pageResults = await Promise.all(
        targetPages.map(async (page) => {
          const token = page.pageAccessToken;
          let pageId = String(page.pageId || "").trim();
          let pageName = String(page.pageName || pageId || "Facebook Page").trim();
          let igUserId = String(page.igAccountId || "").trim();
          let fbOk = false;
          let fbPostId = null;
          let fbPhotoId = null;
          let fbError = null;
          let igOk = false;
          let igPostId = null;
          let igError = null;
          const rawIgUsernameNorm = String(page.igUsername || "").replace(/^@/, "").trim().toLowerCase();
          const shouldPublishFb = hasExplicitSelection ? requestedFbPageIds.has(pageId) : target === "facebook" || target === "both";
          const shouldPublishIg = hasExplicitSelection ? Boolean(
            igUserId && requestedIgTargets.has(igUserId.toLowerCase()) || rawIgUsernameNorm && requestedIgTargets.has(rawIgUsernameNorm) || rawIgUsernameNorm && requestedIgTargets.has(`@${rawIgUsernameNorm}`) || requestedIgTargets.has(pageId.toLowerCase())
          ) : target === "instagram" || target === "both";
          const igLabel = page.igUsername ? page.igUsername.startsWith("@") ? page.igUsername : `@${page.igUsername}` : `${pageName} (Instagram)`;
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
              igError: null
            };
          }
          if (!pageId || shouldPublishIg && !igUserId) {
            try {
              const meUrl = new URL(`${META_GRAPH_BASE_URL}/me`);
              meUrl.searchParams.set(
                "fields",
                "id,name,instagram_business_account{id,username},connected_instagram_account{id,username}"
              );
              meUrl.searchParams.set("access_token", token);
              const meRes = await fetch(meUrl.toString());
              const meData = await meRes.json();
              if (!meRes.ok || meData.error || !meData.id) {
                const msg = meData.error?.message || "Could not verify the connected Facebook Page with Meta Graph API.";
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
                  igError: shouldPublishIg ? `${igLabel}: ${msg}` : null
                };
              }
              pageId = pageId || meData.id;
              pageName = pageName || meData.name || "Facebook Page";
              const igNode = meData.instagram_business_account ?? meData.connected_instagram_account;
              igUserId = igUserId || String(igNode?.id || "");
            } catch (err) {
              const msg = err instanceof Error ? err.message : "Meta Graph verification failed.";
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
                igError: shouldPublishIg ? `${igLabel}: ${msg}` : null
              };
            }
          }
          if (shouldPublishFb) {
            if (uploadedImage) {
              const form = new FormData();
              const bytes = new Uint8Array(uploadedImage.buf);
              form.append(
                "source",
                new Blob([bytes], { type: uploadedImage.mime }),
                `product.${uploadedImage.ext}`
              );
              form.append("caption", message);
              form.append("published", "true");
              form.append("access_token", token);
              const fbRes = await fetch(
                `${META_GRAPH_BASE_URL}/${encodeURIComponent(pageId)}/photos`,
                { method: "POST", body: form }
              );
              const fbData = await fbRes.json();
              if (fbRes.ok && !fbData.error && (fbData.post_id || fbData.id)) {
                fbOk = true;
                fbPostId = fbData.post_id || fbData.id || null;
                fbPhotoId = fbData.id || null;
              } else {
                fbError = await formatMetaPublishError(
                  "Facebook",
                  token,
                  fbData.error,
                  "Photo upload failed."
                );
              }
            } else if (safeImageUrl) {
              const photoUrl = new URL(
                `${META_GRAPH_BASE_URL}/${encodeURIComponent(pageId)}/photos`
              );
              photoUrl.searchParams.set("url", safeImageUrl);
              photoUrl.searchParams.set("caption", message);
              photoUrl.searchParams.set("published", "true");
              photoUrl.searchParams.set("access_token", token);
              const fbRes = await fetch(photoUrl.toString(), { method: "POST" });
              const fbData = await fbRes.json();
              if (fbRes.ok && !fbData.error && (fbData.post_id || fbData.id)) {
                fbOk = true;
                fbPostId = fbData.post_id || fbData.id || null;
                fbPhotoId = fbData.id || null;
              } else {
                fbError = await formatMetaPublishError(
                  "Facebook",
                  token,
                  fbData.error,
                  "Image URL post failed."
                );
              }
            } else {
              const feedUrl = new URL(
                `${META_GRAPH_BASE_URL}/${encodeURIComponent(pageId)}/feed`
              );
              feedUrl.searchParams.set("access_token", token);
              const fbRes = await fetch(feedUrl.toString(), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ message })
              });
              const fbData = await fbRes.json();
              if (fbRes.ok && !fbData.error && fbData.id) {
                fbOk = true;
                fbPostId = fbData.id;
              } else {
                fbError = await formatMetaPublishError(
                  "Facebook",
                  token,
                  fbData.error,
                  "Feed post failed."
                );
              }
            }
          }
          let fbImageUrl = null;
          if (fbOk && fbPhotoId) {
            try {
              const photoInfoUrl = new URL(
                `${META_GRAPH_BASE_URL}/${encodeURIComponent(fbPhotoId)}`
              );
              photoInfoUrl.searchParams.set("fields", "images");
              photoInfoUrl.searchParams.set("access_token", token);
              const photoInfoRes = await fetch(photoInfoUrl.toString());
              if (photoInfoRes.ok) {
                const photoInfo = await photoInfoRes.json();
                const sorted = [...photoInfo.images ?? []].sort(
                  (a, b) => (b.width ?? 0) - (a.width ?? 0)
                );
                if (sorted[0]?.source && sorted[0].source.startsWith("https://")) {
                  fbImageUrl = sorted[0].source;
                }
              }
            } catch {
            }
          }
          if (fbOk && !fbImageUrl && fbPostId) {
            try {
              const postInfoUrl = new URL(
                `${META_GRAPH_BASE_URL}/${encodeURIComponent(fbPostId)}`
              );
              postInfoUrl.searchParams.set("fields", "full_picture,attachments{media{image{src}}}");
              postInfoUrl.searchParams.set("access_token", token);
              const postInfoRes = await fetch(postInfoUrl.toString());
              if (postInfoRes.ok) {
                const postInfo = await postInfoRes.json();
                const candidate = postInfo.attachments?.data?.[0]?.media?.image?.src || postInfo.full_picture || "";
                if (candidate.startsWith("https://")) {
                  fbImageUrl = candidate;
                }
              }
            } catch {
            }
          }
          let tempMediaToken = null;
          if (shouldPublishIg) {
            if (!igUserId) {
              igError = hasExplicitSelection || target === "instagram" || targetPages.length === 1 ? "No Instagram Business Account is linked to this Facebook Page." : null;
            } else {
              let igImageUrl = verifiedExternalImageUrl || fbImageUrl || "";
              if (!igImageUrl && uploadedImage) {
                const appUrl = getAppUrl();
                if (appUrl.startsWith("https://") && !appUrl.includes("localhost")) {
                  const now = Date.now();
                  for (const [k, v] of tempSocialMediaStore.entries()) {
                    if (v.expiresAt <= now) tempSocialMediaStore.delete(k);
                  }
                  tempMediaToken = crypto6.randomBytes(16).toString("hex");
                  tempSocialMediaStore.set(tempMediaToken, {
                    buf: uploadedImage.buf,
                    mime: uploadedImage.mime,
                    expiresAt: now + 3 * 60 * 1e3
                  });
                  igImageUrl = `${appUrl}/api/channels/temp-media/${tempMediaToken}`;
                }
              }
              if (!igImageUrl && safeImageUrl && !isPrivatePreviewHost(new URL(safeImageUrl).hostname)) {
                igImageUrl = safeImageUrl;
              }
              if (!igImageUrl) {
                igError = "Instagram requires a public HTTPS Image URL (or an uploaded photo from your Published App URL).";
              } else {
                const containerUrl = new URL(
                  `${META_GRAPH_BASE_URL}/${encodeURIComponent(igUserId)}/media`
                );
                containerUrl.searchParams.set("image_url", igImageUrl);
                containerUrl.searchParams.set("caption", message);
                containerUrl.searchParams.set("access_token", token);
                const containerRes = await fetch(containerUrl.toString(), { method: "POST" });
                const containerData = await containerRes.json();
                if (!containerRes.ok || containerData.error || !containerData.id) {
                  igError = await formatMetaPublishError(
                    "Instagram",
                    token,
                    containerData.error,
                    "Could not create Instagram media container."
                  );
                } else {
                  const publishUrl = new URL(
                    `${META_GRAPH_BASE_URL}/${encodeURIComponent(igUserId)}/media_publish`
                  );
                  publishUrl.searchParams.set("creation_id", containerData.id);
                  publishUrl.searchParams.set("access_token", token);
                  const pubRes = await fetch(publishUrl.toString(), { method: "POST" });
                  const pubData = await pubRes.json();
                  if (pubRes.ok && !pubData.error && pubData.id) {
                    igOk = true;
                    igPostId = pubData.id;
                  } else {
                    igError = await formatMetaPublishError(
                      "Instagram",
                      token,
                      pubData.error,
                      "Could not publish Instagram media container."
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
            igError: igError ? `${igLabel}: ${igError}` : null
          };
        })
      );
      const perTargetResults = [];
      const fbImageUrls = [];
      let attemptedAnyFb = false;
      let attemptedAnyIg = false;
      for (const r of pageResults) {
        if (r.attemptedFb) {
          attemptedAnyFb = true;
          perTargetResults.push({
            channel: "facebook",
            pageId: r.pageId,
            label: r.pageName,
            ok: r.fbOk,
            postId: r.fbPostId,
            error: r.fbError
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
            channel: "instagram",
            pageId: r.pageId,
            label: r.igLabel,
            ok: r.igOk,
            postId: r.igPostId,
            error: r.igError
          });
        }
        if (r.igOk) {
          anyIgOk = true;
          if (r.igPostId) igPostIds.push(r.igPostId);
        }
        if (r.igError) igErrors.push(r.igError);
      }
      const combinedFbError = fbErrors.length > 0 ? fbErrors.join(" | ") : null;
      const combinedIgError = igErrors.length > 0 ? igErrors.join(" | ") : null;
      if (hasExplicitSelection && !attemptedAnyFb && !attemptedAnyIg) {
        res.status(400).json({
          ok: false,
          error: "None of the selected Facebook Pages or Instagram handles are currently connected."
        });
        return;
      }
      if (!anyFbOk && !anyIgOk) {
        const combined = [combinedFbError, combinedIgError].filter(Boolean).join(" | ");
        recordStoreDiagnostic(storeId, "error", combined || "Meta social publishing failed.");
        res.status(502).json({
          ok: false,
          results: perTargetResults,
          error: combined || "Failed to publish to selected Facebook/Instagram accounts."
        });
        return;
      }
      recordStoreDiagnostic(
        storeId,
        "ok",
        `Published product post${fbPostIds.length > 0 ? ` (FB ${fbPostIds.join(", ")})` : ""}${igPostIds.length > 0 ? ` (IG ${igPostIds.join(", ")})` : ""}.`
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
        results: perTargetResults
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "Failed to publish post to Meta."
      });
    }
  });
  const handleMetaWebhookVerification = (req, res) => {
    const verifyToken = normalizeSecretEnv(
      process.env.META_WEBHOOK_VERIFY_TOKEN,
      "META_WEBHOOK_VERIFY_TOKEN"
    );
    if (!verifyToken) {
      globalVerifyDiagnostic = {
        at: (/* @__PURE__ */ new Date()).toISOString(),
        status: "error",
        detail: "Verification request received, but META_WEBHOOK_VERIFY_TOKEN is not set."
      };
      res.status(503).json({
        error: "META_WEBHOOK_VERIFY_TOKEN is not configured in server secrets."
      });
      return;
    }
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];
    if (mode === "subscribe" && typeof token === "string" && token.trim() === verifyToken && typeof challenge === "string") {
      globalVerifyDiagnostic = {
        at: (/* @__PURE__ */ new Date()).toISOString(),
        status: "verified",
        detail: `Webhook verification challenge succeeded on ${req.path}.`
      };
      res.status(200).send(challenge);
      return;
    }
    globalVerifyDiagnostic = {
      at: (/* @__PURE__ */ new Date()).toISOString(),
      status: "rejected",
      detail: `Verification token mismatch on GET ${req.path}.`
    };
    res.status(403).send("Forbidden");
  };
  app.get("/api/webhooks/meta", handleMetaWebhookVerification);
  app.get("/api/webhooks/whatsapp", handleMetaWebhookVerification);
  const verifyMetaWebhookSignature = (req, res) => {
    const appSecret = normalizeSecretEnv(process.env.META_APP_SECRET, "META_APP_SECRET");
    if (!appSecret) {
      globalVerifyDiagnostic = {
        at: (/* @__PURE__ */ new Date()).toISOString(),
        status: "error",
        detail: "Incoming Meta/WhatsApp POST received, but META_APP_SECRET is not set."
      };
      res.status(503).json({
        error: "META_APP_SECRET is not configured in server secrets."
      });
      return false;
    }
    const signatureHeader = req.headers["x-hub-signature-256"];
    const rawBody = req.rawBody;
    if (typeof signatureHeader !== "string" || !rawBody) {
      globalVerifyDiagnostic = {
        at: (/* @__PURE__ */ new Date()).toISOString(),
        status: "rejected",
        detail: "Incoming webhook POST missing X-Hub-Signature-256 header."
      };
      res.status(401).json({ error: "Missing webhook signature." });
      return false;
    }
    const expectedHash = "sha256=" + crypto6.createHmac("sha256", appSecret).update(rawBody).digest("hex");
    const sigBuf = Buffer.from(signatureHeader.trim());
    const expBuf = Buffer.from(expectedHash);
    if (sigBuf.length !== expBuf.length || !crypto6.timingSafeEqual(sigBuf, expBuf)) {
      globalVerifyDiagnostic = {
        at: (/* @__PURE__ */ new Date()).toISOString(),
        status: "rejected",
        detail: "HMAC signature mismatch \u2014 verify META_APP_SECRET matches Meta App Basic Settings."
      };
      res.status(401).json({ error: "Invalid webhook signature." });
      return false;
    }
    return true;
  };
  const ingestWhatsAppWebhookPayload = (rawBody) => {
    const payload = rawBody;
    const countsByStore = /* @__PURE__ */ new Map();
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        if (change.field && change.field !== "messages") continue;
        const val = change.value;
        if (!val) continue;
        const phoneNumberId = val.metadata?.phone_number_id;
        const targetStoreId = resolveStoreIdByWaPhoneId(phoneNumberId);
        if (!targetStoreId) {
          console.warn(
            `[WhatsApp Webhook] Ignoring event for unbound Phone Number ID ${phoneNumberId || "unknown"}`
          );
          continue;
        }
        const contactNames = /* @__PURE__ */ new Map();
        for (const c of val.contacts ?? []) {
          if (c.wa_id && c.profile?.name?.trim()) {
            contactNames.set(c.wa_id.replace(/\D/g, ""), c.profile.name.trim().slice(0, 90));
          }
        }
        for (const msg of val.messages ?? []) {
          const waDigits = (msg.from || "").replace(/\D/g, "");
          if (!waDigits) continue;
          const textBody = msg.text?.body?.trim() || msg.interactive?.button_reply?.title?.trim() || msg.interactive?.list_reply?.title?.trim() || msg.button?.text?.trim() || (msg.type ? `[Sent ${msg.type} on WhatsApp]` : "");
          if (!textBody) continue;
          const rawEventId = msg.id ? `wa-${msg.id}` : `wa-${waDigits}-${Date.now()}`;
          const dedupKey = `${targetStoreId}:${rawEventId}`;
          if (markWebhookEventSeen(dedupKey)) continue;
          const profileName = contactNames.get(waDigits);
          const senderName = profileName || `+${waDigits}`;
          pushStoreWebhookEvent({
            id: rawEventId,
            storeId: targetStoreId,
            channel: "whatsapp",
            sourceType: "dm",
            senderId: waDigits,
            senderName,
            text: textBody.slice(0, 1800),
            receivedAt: msg.timestamp ? new Date(Number(msg.timestamp) * 1e3).toISOString() : (/* @__PURE__ */ new Date()).toISOString()
          });
          countsByStore.set(targetStoreId, (countsByStore.get(targetStoreId) ?? 0) + 1);
        }
      }
    }
    for (const [storeId, count] of countsByStore.entries()) {
      recordStoreDiagnostic(
        storeId,
        "ok",
        `Received whatsapp webhook (${count} message${count === 1 ? "" : "s"} queued).`
      );
    }
  };
  app.post("/api/webhooks/whatsapp", (req, res) => {
    if (!verifyMetaWebhookSignature(req, res)) return;
    ingestWhatsAppWebhookPayload(req.body);
    res.status(200).send("EVENT_RECEIVED");
  });
  app.post("/api/webhooks/meta", (req, res) => {
    if (!verifyMetaWebhookSignature(req, res)) return;
    const rawBody = req.body;
    const payload = rawBody;
    webhookQueueStats.receivedBatches += 1;
    webhookQueueStats.lastEventAt = (/* @__PURE__ */ new Date()).toISOString();
    res.status(200).send("EVENT_RECEIVED");
    webhookQueueStats.inFlightBatches += 1;
    setImmediate(() => {
      void (async () => {
        try {
          if (payload.object === "whatsapp_business_account") {
            ingestWhatsAppWebhookPayload(rawBody);
            return;
          }
          const channel = payload.object === "instagram" ? "instagram" : "facebook";
          const storeStats = /* @__PURE__ */ new Map();
          const getStats = (storeId) => {
            let s = storeStats.get(storeId);
            if (!s) {
              s = { ingested: 0, echoes: 0, selfComments: 0, notes: [] };
              storeStats.set(storeId, s);
            }
            return s;
          };
          const pushEvent = (normalized) => {
            pushStoreWebhookEvent(normalized);
            getStats(normalized.storeId).ingested += 1;
            webhookQueueStats.processedEvents += 1;
          };
          for (const entry of payload.entry ?? []) {
            const entryEntityId = entry.id || entry.messaging?.[0]?.recipient?.id || entry.standby?.[0]?.recipient?.id;
            let targetStoreId = resolveStoreIdByEntityId(entryEntityId) || resolveStoreIdByEntityId(entry.messaging?.[0]?.recipient?.id) || resolveStoreIdByEntityId(entry.standby?.[0]?.recipient?.id);
            if (!targetStoreId && channel === "instagram" && entryEntityId) {
              for (const storeEntry of getAllStoreConnectedPageEntries()) {
                for (const page of storeEntry.pages) {
                  if (page.igAccountId || !page.pageAccessToken) continue;
                  try {
                    const meUrl = new URL(`${META_GRAPH_BASE_URL}/me`);
                    meUrl.searchParams.set(
                      "fields",
                      "id,name,instagram_business_account{id,username},connected_instagram_account{id,username}"
                    );
                    meUrl.searchParams.set("access_token", page.pageAccessToken);
                    const meRes = await fetch(meUrl.toString());
                    if (!meRes.ok) continue;
                    const meData = await meRes.json();
                    const igNode = meData.instagram_business_account ?? meData.connected_instagram_account;
                    if (igNode?.id) {
                      const updatedIgId = String(igNode.id).trim();
                      const updatedIgUsername = igNode.username ? `@${String(igNode.username).replace(/^@/, "").slice(0, 75)}` : page.igUsername;
                      bindStoreConnectedPage(storeEntry.storeId, {
                        ...page,
                        pageId: page.pageId || String(meData.id || ""),
                        pageName: page.pageName || String(meData.name || "Facebook Page").slice(0, 120),
                        igAccountId: updatedIgId,
                        igUsername: updatedIgUsername
                      });
                      if (updatedIgId === entryEntityId) {
                        targetStoreId = storeEntry.storeId;
                        break;
                      }
                    }
                  } catch {
                  }
                }
                if (targetStoreId) break;
              }
            }
            if (!targetStoreId) {
              console.warn(
                `[Meta Webhook] Ignoring event for unbound ${channel} entity ${entryEntityId || "unknown"}`
              );
              continue;
            }
            const stats = getStats(targetStoreId);
            const entryPages = getStoreConnectedPages(targetStoreId);
            const matchedEntryPage = entryPages.find((p) => p.pageId === entryEntityId || p.igAccountId === entryEntityId) || entryPages[0];
            const entrySourcePageId = matchedEntryPage?.pageId || (channel === "facebook" ? entryEntityId : void 0);
            const entrySourcePageName = matchedEntryPage?.pageName || void 0;
            const entrySourceIgUsername = channel === "instagram" && matchedEntryPage?.igUsername ? matchedEntryPage.igUsername.startsWith("@") ? matchedEntryPage.igUsername : `@${matchedEntryPage.igUsername}` : void 0;
            const items = [...entry.messaging ?? [], ...entry.standby ?? []];
            for (const msgEvent of items) {
              if (msgEvent.message?.is_echo) {
                stats.echoes += 1;
                continue;
              }
              const senderId = msgEvent.sender?.id;
              const isSelfSender = Boolean(senderId) && (senderId === entryEntityId || entryPages.some((p) => senderId === p.pageId || senderId === p.igAccountId));
              if (isSelfSender) {
                stats.echoes += 1;
                continue;
              }
              let text = msgEvent.message?.text;
              if ((!text || !text.trim()) && (msgEvent.postback?.title || msgEvent.postback?.payload)) {
                text = msgEvent.postback.title || msgEvent.postback.payload;
              } else if ((!text || !text.trim()) && msgEvent.message?.sticker_id !== void 0) {
                text = "[Sent sticker]";
              } else if ((!text || !text.trim()) && Array.isArray(msgEvent.message?.attachments) && msgEvent.message.attachments.length > 0) {
                const attType = msgEvent.message.attachments[0]?.type || "media";
                text = `[Sent ${attType} attachment]`;
              }
              if (typeof text === "string" && text.trim() && typeof senderId === "string") {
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
                  sourceType: "dm",
                  sourcePageId: entrySourcePageId,
                  sourcePageName: entrySourcePageName,
                  sourceIgUsername: entrySourceIgUsername,
                  senderId,
                  senderName,
                  text: text.trim().slice(0, 1800),
                  receivedAt: (/* @__PURE__ */ new Date()).toISOString()
                });
              }
            }
            for (const change of entry.changes ?? []) {
              const val = change.value;
              if (!val) continue;
              const isAddVerb = !val.verb || val.verb === "add";
              const isFbComment = change.field === "feed" && isAddVerb && (val.item === "comment" || Boolean(val.comment_id));
              const isIgComment = (change.field === "comments" || change.field === "live_comments") && isAddVerb;
              if (!isFbComment && !isIgComment) {
                if (change.field === "feed") {
                  stats.notes.push(`Ignored feed event (${val.item || "unknown"}/${val.verb || "none"})`);
                }
                continue;
              }
              const rawCommentText = (val.message || val.text || "").trim();
              const commentText = rawCommentText || (val.photo ? "[Comment photo]" : val.video ? "[Comment video]" : val.link ? "[Comment link]" : "");
              const rawCommentId = val.comment_id || val.id || "";
              const fromIgUsername = (val.from?.username || "").replace(/^@/, "").trim();
              const senderId = val.from?.id || val.sender_id || (fromIgUsername ? `ig_${fromIgUsername}` : rawCommentId);
              const boundStorePages = getStoreConnectedPages(targetStoreId);
              const isSelfById = Boolean(senderId) && (senderId === entryEntityId || boundStorePages.some((p) => senderId === p.pageId || senderId === p.igAccountId));
              const isSelfByIgHandle = channel === "instagram" && Boolean(fromIgUsername) && boundStorePages.some(
                (p) => p.igUsername && p.igUsername.replace(/^@/, "").trim().toLowerCase() === fromIgUsername.toLowerCase()
              );
              if (isSelfById || isSelfByIgHandle) {
                stats.selfComments += 1;
                continue;
              }
              if (!commentText || !senderId) {
                stats.notes.push("Comment event had empty text or missing sender");
                continue;
              }
              const commentId = rawCommentId || `cmt-${senderId}-${Date.now()}`;
              const rawEventId = `cmt-${commentId}`;
              const dedupKey = `${targetStoreId}:${rawEventId}`;
              if (markWebhookEventSeen(dedupKey)) continue;
              const senderNameFromPayload = val.from?.name || val.sender_name || (val.from?.username ? `@${val.from.username}` : "");
              const senderName = senderNameFromPayload.trim().slice(0, 90) || await lookupMetaSenderName(senderId, channel, entryEntityId, rawCommentId);
              if (rawCommentId) {
                rememberSenderCommentId(targetStoreId, channel, senderId, rawCommentId);
              }
              let autoReplied = false;
              let autoReplyText;
              let autoReplyMode;
              let autoReplyTopic;
              let autoReplyError;
              const postId = (val.post_id || val.media?.id || "").trim();
              const parentId = (val.parent_id || "").trim();
              const triggerCfg = getStoreTriggerConfig(targetStoreId);
              const catalogProducts = getStoreCatalogProducts(targetStoreId);
              const pageToken = resolveMetaPageTokenByEntityId(entryEntityId, channel) || resolveMetaPageToken(targetStoreId, entryEntityId, channel);
              let resolution = resolveProductAndVariantFromComment(commentText, catalogProducts, {
                postId,
                parentId
              });
              let postCaption = "";
              if (!resolution.matchedProduct && postId && pageToken) {
                postCaption = await resolveMetaPostCaption(postId, pageToken);
                if (postCaption) {
                  resolution = resolveProductAndVariantFromComment(commentText, catalogProducts, {
                    postId,
                    parentId,
                    postCaption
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
                  appOrigin: triggerCfg.appOrigin || getAppUrl()
                },
                catalogProducts,
                { postId, parentId, postCaption }
              );
              if (!triggerCfg.enabled) {
                stats.notes.push("Comment trigger is currently paused");
              } else if (!matchResult.matched) {
                stats.notes.push(
                  "Comment did not match Price, Delivery, Location, or general trigger keywords"
                );
              } else if (!rawCommentId) {
                stats.notes.push(
                  "Webhook comment matched topic rule but lacked comment_id for auto-reply"
                );
              } else {
                const resolvedPageId = resolveMetaPageId(targetStoreId, entryEntityId, channel) || (channel === "facebook" ? entryEntityId : void 0);
                if (pageToken) {
                  const replyText = matchResult.replyText;
                  const mode = triggerCfg.replyMode || "private_dm";
                  autoReplyMode = mode;
                  autoReplyTopic = matchResult.primaryTopic;
                  if (channel === "instagram" && !resolvedPageId) {
                    const igId = resolveMetaIgAccountId(targetStoreId, entryEntityId);
                    console.warn(
                      `[Meta Webhook] IG comment auto-reply has no linked FB pageId (igAccountId=${igId ?? "unknown"}, falling back to /me/messages)`
                    );
                  }
                  try {
                    const dmPromise = mode === "private_dm" || mode === "both" ? dispatchMetaGraphMessage({
                      pageToken,
                      channel,
                      pageId: resolvedPageId,
                      commentId: rawCommentId,
                      text: replyText
                    }) : null;
                    const pubPromise = mode === "public_comment" || mode === "both" ? dispatchMetaPublicCommentReply({
                      pageToken,
                      channel,
                      commentId: rawCommentId,
                      text: replyText
                    }) : null;
                    const [dmRes, pubRes] = await Promise.all([dmPromise, pubPromise]);
                    const anyOk = Boolean(dmRes?.ok || pubRes?.ok);
                    if (anyOk) {
                      autoReplied = true;
                      autoReplyText = replyText;
                      const skuSuffix = matchResult.matchedProductSku ? ` \xB7 SKU ${matchResult.matchedProductSku}${matchResult.matchedVariant ? ` (${matchResult.matchedVariant})` : ""}` : "";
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
                      autoReplyError = dmRes?.error || pubRes?.error || "Meta declined automatic comment reply.";
                      stats.notes.push(`Auto-reply failed: ${autoReplyError}`);
                    }
                  } catch (err) {
                    autoReplyError = err instanceof Error ? err.message : "Network error sending automatic comment reply.";
                    stats.notes.push(`Auto-reply failed: ${autoReplyError}`);
                  }
                } else {
                  autoReplyError = "No Meta Page token connected on server to send auto-reply.";
                  stats.notes.push(autoReplyError);
                }
              }
              pushEvent({
                id: rawEventId,
                storeId: targetStoreId,
                channel,
                sourceType: "comment",
                sourcePageId: entrySourcePageId,
                sourcePageName: entrySourcePageName,
                sourceIgUsername: entrySourceIgUsername,
                commentId: rawCommentId || void 0,
                postId: postId || void 0,
                postCaption: postCaption ? postCaption.slice(0, 400) : void 0,
                detectedProductId: resolution.matchedProduct?.id,
                detectedSku: resolution.matchedProduct?.sku,
                detectedVariant: resolution.matchedVariant,
                senderId,
                senderName,
                text: commentText.slice(0, 1800),
                receivedAt: (/* @__PURE__ */ new Date()).toISOString(),
                autoReplied,
                autoReplyText,
                autoReplyMode,
                autoReplyTopic,
                autoReplyError
              });
            }
          }
          for (const [storeId, stats] of storeStats.entries()) {
            if (stats.selfComments > 0) {
              stats.notes.push(
                `Skipped ${stats.selfComments} comment made as the Page itself (test using a personal Facebook profile)`
              );
            }
            const extraNotes = stats.notes.length > 0 ? ` \xB7 ${stats.notes.join(" \xB7 ")}` : "";
            const hasFailure = stats.notes.some(
              (n) => n.includes("failed") || n.includes("No Meta Page token")
            );
            recordStoreDiagnostic(
              storeId,
              hasFailure ? "error" : "ok",
              `Received ${channel} webhook (${stats.ingested} event${stats.ingested === 1 ? "" : "s"} queued${stats.echoes > 0 ? `, ${stats.echoes} echo ignored` : ""})${extraNotes}.`
            );
          }
        } catch (err) {
          webhookQueueStats.asyncErrorCount += 1;
          webhookQueueStats.lastAsyncErrorAt = (/* @__PURE__ */ new Date()).toISOString();
          webhookQueueStats.lastAsyncErrorSummary = err instanceof Error ? err.message.slice(0, 180) : "Unexpected webhook processing error.";
          console.error("[Meta Webhook] Async processing error:", webhookQueueStats.lastAsyncErrorSummary);
        } finally {
          webhookQueueStats.inFlightBatches = Math.max(0, webhookQueueStats.inFlightBatches - 1);
        }
      })();
    });
  });
  app.post("/api/ai/draft-reply", async (req, res) => {
    const body = req.body;
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({
        error: access.status === 401 ? "Please sign in with a verified Google account to draft AI replies." : access.error
      });
      return;
    }
    const rateCheck = checkStoreAiRateLimit(access.storeId);
    if (!rateCheck.allowed) {
      if (rateCheck.retryAfterSec) {
        res.setHeader("Retry-After", String(rateCheck.retryAfterSec));
      }
      res.status(429).json({ error: rateCheck.reason || "Rate limit exceeded." });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "GEMINI_API_KEY is not configured. Add it in Settings > Secrets."
      });
      return;
    }
    if (!body || body.channel !== "facebook" && body.channel !== "instagram" && body.channel !== "whatsapp" || typeof body.customerName !== "string" || !body.store || !Array.isArray(body.messages) || !Array.isArray(body.products)) {
      res.status(400).json({ error: "Invalid draft request payload." });
      return;
    }
    const recentMessages = body.messages.slice(-12).filter(
      (m) => m && (m.sender === "customer" || m.sender === "seller") && typeof m.text === "string"
    ).map(
      (m) => `${m.sender === "customer" ? body.customerName : "Seller"}: ${(m.text ?? "").slice(0, 800)}`
    );
    const catalogLines = body.products.slice(0, 40).filter((p) => p && typeof p.name === "string").map((p) => {
      const colorLabels = Array.isArray(p.colors) ? p.colors.map((c) => String(c || "").split("|")[0].trim()).filter(Boolean) : [];
      const colorPart = colorLabels.length > 0 ? ` | Colors: ${colorLabels.join(", ")}` : "";
      return `- [${p.id}] ${p.name} (SKU: ${p.sku}) | Price: ${body.store.currency} ${p.price} | Stock: ${p.stock} | Active: ${p.active}${colorPart} | Variants: ${Array.isArray(p.variants) && p.variants.length > 0 ? p.variants.join(", ") : "Standard"} | Info: ${p.description ?? ""}`;
    });
    const toneGuidance = body.store.aiTone === "concise" ? "Keep the reply crisp, direct, and under 35 words." : body.store.aiTone === "professional" ? "Keep the reply polite, structured, and trustworthy in 2-4 sentences." : "Keep the reply warm, conversational, and helpful like a boutique shop owner in 2-4 sentences.";
    const replyLang = body.store.replyLanguage ?? "auto";
    const languageGuidance = replyLang === "roman_nepali" ? 'Write the reply in natural, polite Romanized Nepali (Nepali language written in Latin/English script, e.g. "Namaste! Yo item ko price ... ho, stock ma available cha. Delivery fee ... lagcha."). Keep numbers, SKUs, and currency clear.' : replyLang === "hinglish" ? 'Write the reply in warm, natural Hinglish (Hindi-English conversational blend written in Latin script, e.g. "Namaste! Yeh item abhi stock mein hai..."). Keep numbers, SKUs, and currency clear.' : replyLang === "nepali_devanagari" ? "Write the reply in polite Nepali using Devanagari script (\u0928\u092E\u0938\u094D\u0924\u0947!). Keep SKUs, prices, and currency clear." : replyLang === "english" ? "Write the reply in clear English." : 'Auto-detect the customer language/script from their latest message: if they write in Romanized Nepali (e.g. "kati ho", "available cha", "delivery huncha", "kata bata"), reply naturally in polite Romanized Nepali; if they write in Hinglish (e.g. "kitne ka", "milega", "bhai"), reply in natural Hinglish; if they write in Devanagari Nepali/Hindi, match Devanagari; otherwise reply in English.';
    const insideFee = Math.max(0, Number(body.store.shippingFee) || 0);
    const outsideFee = Math.max(
      0,
      Number(body.store.outsideValleyShippingFee ?? body.store.shippingFee) || 0
    );
    const codAvailable = body.store.codEnabled !== false;
    const channelLabelText = body.channel === "instagram" ? "Instagram DM" : body.channel === "whatsapp" ? "WhatsApp" : "Facebook Messenger";
    const postContextLines = [];
    if (body.postContext?.detectedSku || body.postContext?.detectedProductId) {
      postContextLines.push(
        `Matched Social Post Product ID: ${body.postContext.detectedProductId || "Unknown"} | SKU: ${body.postContext.detectedSku || "Unknown"}`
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
Cash on Delivery (COD): ${codAvailable ? "Available" : "Not available (Prepaid only)"}
Shipping & Store Policy: ${body.store.shippingPolicy || "Standard local delivery available."}
Shop Location: ${body.store.shopLocation?.trim() ? body.store.shopLocation.trim() : "Not specified yet \u2014 ask buyer for delivery area or check with admin"}
QR / Link Payment Ready: ${body.store.paymentConfigured ? `Yes (${body.store.paymentLabel || "Payment QR & Link"})` : "Not configured"}
Customer Notes: ${body.customerNotes ? body.customerNotes.slice(0, 300) : "None"}
${postContextLines.length > 0 ? `
Post & Comment Context:
${postContextLines.join("\n")}` : ""}

Product Catalog:
${catalogLines.length > 0 ? catalogLines.join("\n") : "No products listed yet."}`;
    const prompt = `Conversation transcript:
${recentMessages.join("\n")}

Draft the next reply from the Seller to ${body.customerName}, classify the customer's primary intent, list relevant product IDs from the catalog, and extract any phone number, delivery address, delivery zone, or chosen color/variant option mentioned by the buyer.`;
    const draftSchema = {
      type: "object",
      properties: {
        draftText: {
          type: "string",
          description: "Ready-to-send reply message for the seller to review and approve."
        },
        detectedIntent: {
          type: "string",
          description: "One of: price_inquiry, order_intent, shipping, support, general"
        },
        suggestedProductIds: {
          type: "array",
          items: { type: "string" },
          description: "Matching product IDs from the catalog referenced in the thread."
        },
        summaryNote: {
          type: "string",
          description: "Short 1-line explanation of what the AI based this draft on."
        },
        extractedPhone: {
          type: "string",
          description: "Buyer phone number if mentioned in messages, otherwise empty string."
        },
        extractedAddress: {
          type: "string",
          description: "Buyer delivery address/area if mentioned in messages, otherwise empty string."
        },
        extractedZone: {
          type: "string",
          description: "One of: inside_valley, outside_valley, pickup, unknown"
        },
        extractedVariant: {
          type: "string",
          description: "Chosen color, size, or variant option mentioned by the buyer (matching catalog variants if possible), otherwise empty string."
        }
      },
      required: ["draftText", "detectedIntent", "suggestedProductIds", "summaryNote"]
    };
    const isTransientAiError = (err) => {
      const e = err;
      const status = typeof e?.status === "number" ? e.status : 0;
      const msg = (err instanceof Error ? err.message : String(err ?? "")).toLowerCase();
      return status === 503 || status === 429 || status === 500 || status === 502 || status === 504 || msg.includes("503") || msg.includes("429") || msg.includes("unavailable") || msg.includes("high demand") || msg.includes("resource_exhausted") || msg.includes("overloaded") || msg.includes("temporarily") || msg.includes("rate limit");
    };
    const formatFriendlyAiError = (err) => {
      const e = err;
      const raw = err instanceof Error ? err.message : "Failed to generate AI reply draft.";
      let extractedMsg = raw;
      let extractedCode = typeof e?.status === "number" ? e.status : 502;
      try {
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          if (parsed?.error?.message) {
            extractedMsg = parsed.error.message;
          }
          if (typeof parsed?.error?.code === "number") {
            extractedCode = parsed.error.code;
          }
        }
      } catch {
      }
      const lower = extractedMsg.toLowerCase();
      if (extractedCode === 503 || lower.includes("high demand") || lower.includes("unavailable") || lower.includes("overloaded")) {
        return {
          httpStatus: 503,
          message: "AI drafting is temporarily experiencing high demand. Please click Generate Draft again in a few seconds."
        };
      }
      if (extractedCode === 429 || lower.includes("quota") || lower.includes("rate limit")) {
        return {
          httpStatus: 429,
          message: "AI drafting quota is temporarily busy. Please wait a moment and try again."
        };
      }
      return { httpStatus: 502, message: extractedMsg };
    };
    const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const runDraftInteraction = async (model, useLowThinking) => {
      const interaction = await ai.interactions.create({
        model,
        input: prompt,
        system_instruction: systemInstruction,
        store: false,
        ...useLowThinking ? { generation_config: { thinking_level: "low" } } : {},
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: draftSchema
        }
      });
      return (interaction.output_text ?? "{}").trim();
    };
    try {
      let rawText = "{}";
      const attempts = [
        { model: "gemini-4-hydrogen", useLowThinking: true, delayMs: 0 },
        { model: "gemini-4-hydrogen", useLowThinking: true, delayMs: 850 },
        { model: "gemini-3.5-flash-lite", useLowThinking: false, delayMs: 400 }
      ];
      let lastErr = null;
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
      const parsed = JSON.parse(rawText);
      const validIntents = /* @__PURE__ */ new Set([
        "price_inquiry",
        "order_intent",
        "shipping",
        "support",
        "general"
      ]);
      const detectedIntent = parsed.detectedIntent && validIntents.has(parsed.detectedIntent) ? parsed.detectedIntent : "general";
      const validZones = /* @__PURE__ */ new Set(["inside_valley", "outside_valley", "pickup", "unknown"]);
      const extractedZone = parsed.extractedZone && validZones.has(parsed.extractedZone) ? parsed.extractedZone : "unknown";
      res.json({
        draftText: parsed.draftText ?? "",
        detectedIntent,
        suggestedProductIds: Array.isArray(parsed.suggestedProductIds) ? parsed.suggestedProductIds.slice(0, 5) : [],
        summaryNote: parsed.summaryNote ?? "",
        extractedPhone: typeof parsed.extractedPhone === "string" ? parsed.extractedPhone.trim().slice(0, 32) : "",
        extractedAddress: typeof parsed.extractedAddress === "string" ? parsed.extractedAddress.trim().slice(0, 300) : "",
        extractedZone,
        extractedVariant: typeof parsed.extractedVariant === "string" ? parsed.extractedVariant.trim().slice(0, 80) : ""
      });
    } catch (err) {
      const friendly = formatFriendlyAiError(err);
      console.error("Gemini draft-reply error:", friendly.message);
      res.status(friendly.httpStatus).json({ error: friendly.message });
    }
  });
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [
        {
          name: "disable-hmr-ws-in-middleware",
          enforce: "post",
          transform(code, id) {
            if (!id.includes("vite/dist/client/client.mjs") && !id.includes("@vite/client")) {
              return null;
            }
            const patched = code.replace("transport.connect(createHMRHandler(handleMessage));", "void 0;").replace("setupForwardConsoleHandler(transport, forwardConsole);", "void 0;");
            return patched === code ? null : { code: patched, map: null };
          }
        }
      ],
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path4.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path4.join(distPath, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`SocialDesk AI server listening on port ${PORT}`);
  });
}
startServer().catch((err) => {
  console.error("Fatal server startup error:", err);
  process.exit(1);
});
