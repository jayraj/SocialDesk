/**
 * Centralized Meta Graph API configuration and structured error translation.
 * Set META_GRAPH_API_VERSION (e.g. "v22.0") in environment variables to upgrade globally.
 */

const RAW_VERSION = (process.env['META_GRAPH_API_VERSION'] || '').trim();
const VALID_VERSION = /^v\d{2}\.\d+$/.test(RAW_VERSION) ? RAW_VERSION : 'v21.0';

export const META_GRAPH_API_VERSION = VALID_VERSION;
export const META_GRAPH_BASE_URL = `https://graph.facebook.com/${META_GRAPH_API_VERSION}`;

export const INSTAGRAM_DM_MAX_CHARS = 1000;
export const FACEBOOK_DM_MAX_CHARS = 2000;
export const INSTAGRAM_COMMENT_MAX_CHARS = 2200;

export function metaGraphUrl(edgePath: string): string {
  const clean = edgePath.startsWith('/') ? edgePath.slice(1) : edgePath;
  return `${META_GRAPH_BASE_URL}/${clean}`;
}

export function clampMetaMessageText(
  text: string,
  channel: 'facebook' | 'instagram',
  kind: 'dm' | 'comment' = 'dm'
): string {
  const trimmed = (text ?? '').trim();
  const max =
    channel === 'instagram'
      ? kind === 'comment'
        ? INSTAGRAM_COMMENT_MAX_CHARS
        : INSTAGRAM_DM_MAX_CHARS
      : FACEBOOK_DM_MAX_CHARS;
  if (trimmed.length <= max) return trimmed;
  return trimmed.slice(0, max - 1).trimEnd() + '…';
}

export function normalizeMetaRecipientId(recipientId?: string): string {
  if (!recipientId) return '';
  return recipientId.trim().replace(/^meta-(?:fb|ig):/i, '').trim();
}

export function isValidMetaRecipientId(recipientId?: string): boolean {
  const clean = normalizeMetaRecipientId(recipientId);
  return /^\d{5,32}$/.test(clean);
}

export function isSyntheticIgRecipientId(
  channel: 'facebook' | 'instagram',
  recipientId?: string
): boolean {
  if (channel !== 'instagram' || !recipientId) return false;
  return /^ig_/i.test(normalizeMetaRecipientId(recipientId));
}

export type MetaErrorCategory =
  | 'window_closed'
  | 'already_replied'
  | 'token_expired'
  | 'permission_denied'
  | 'rate_limited'
  | 'spam_or_policy'
  | 'media_error'
  | 'invalid_request'
  | 'unknown';

export interface TranslatedMetaError {
  code: number | null;
  subcode: number | null;
  category: MetaErrorCategory;
  userMessage: string;
  actionHint: string;
  needsReconnect: boolean;
  retryable: boolean;
  rawMessage: string;
}

export function translateMetaGraphError(
  input: {
    code?: number;
    error_subcode?: number;
    message?: string;
    isCommentReply?: boolean;
  },
  fallbackMessage = 'Meta Graph API rejected this request.'
): TranslatedMetaError {
  const code = typeof input.code === 'number' ? input.code : null;
  const subcode = typeof input.error_subcode === 'number' ? input.error_subcode : null;
  const rawMessage = (input.message || fallbackMessage).trim();
  const lower = rawMessage.toLowerCase();

  if (code === 10900 || lower.includes('already replied')) {
    return {
      code: code ?? 10900,
      subcode,
      category: 'already_replied',
      userMessage: 'Private Reply already sent to this comment.',
      actionHint:
        'Meta allows only 1 Private Reply DM per comment. Reply publicly on the comment or wait for the customer to message your Page.',
      needsReconnect: false,
      retryable: false,
      rawMessage,
    };
  }

  if (
    code === 10903 ||
    subcode === 1893049 ||
    lower.includes('cant reply to this activity') ||
    lower.includes("can't reply to this activity")
  ) {
    return {
      code: code ?? 10903,
      subcode: subcode ?? 1893049,
      category: 'window_closed',
      userMessage: 'Facebook blocked sending a Private Reply DM to this comment.',
      actionHint:
        'This happens if the comment does not accept Private Replies, the commenter restricts Page messages, or (in Development Mode) the commenter is not a Tester on your Meta App. Reply publicly under the comment instead.',
      needsReconnect: false,
      retryable: false,
      rawMessage,
    };
  }

  if (
    subcode === 2534025
  ) {
    return {
      code: code ?? 100,
      subcode,
      category: 'window_closed',
      userMessage: 'This Instagram comment is no longer eligible for a Private Reply DM.',
      actionHint:
        'It may be older than 7 days, already replied to, deleted, or on a finished Live stream. Reply publicly on the comment instead.',
      needsReconnect: false,
      retryable: false,
      rawMessage,
    };
  }

  if (subcode === 2534038) {
    return {
      code: code ?? 100,
      subcode,
      category: 'invalid_request',
      userMessage: 'Reply message exceeded Instagram’s 1,000-character limit.',
      actionHint: 'Shorten your reply template or message text and try again.',
      needsReconnect: false,
      retryable: false,
      rawMessage,
    };
  }

  if (subcode === 1545041 || subcode === 2534041) {
    return {
      code: code ?? 200,
      subcode,
      category: 'permission_denied',
      userMessage: 'Instagram could not deliver this DM because the commenter is unavailable.',
      actionHint:
        'Their account may restrict message requests from businesses (or they are not added as an Instagram Tester while your Meta App is in Development mode).',
      needsReconnect: false,
      retryable: false,
      rawMessage,
    };
  }

  if (
    code === 10 ||
    code === 2018278 ||
    code === 131047 ||
    subcode === 2534022 ||
    lower.includes('outside of allowed window') ||
    lower.includes('re-engagement message')
  ) {
    return {
      code: code ?? 10,
      subcode,
      category: 'window_closed',
      userMessage: input.isCommentReply
        ? 'Comment private-reply window closed (older than 7 days or already used).'
        : '24-hour messaging window closed.',
      actionHint: input.isCommentReply
        ? 'Reply publicly on the comment or ask the customer to send a direct message first.'
        : 'Wait for the customer to reply again, or reach them via phone/approved WhatsApp template.',
      needsReconnect: false,
      retryable: false,
      rawMessage,
    };
  }

  if (
    code === 190 ||
    code === 102 ||
    lower.includes('error validating access token') ||
    lower.includes('session has expired') ||
    lower.includes('token has expired')
  ) {
    return {
      code: code ?? 190,
      subcode,
      category: 'token_expired',
      userMessage: 'Your Meta connection expired or was revoked.',
      actionHint:
        'Open Settings → Channels and click Reconnect Facebook & Instagram to refresh access.',
      needsReconnect: true,
      retryable: false,
      rawMessage,
    };
  }

  if (
    code === 200 ||
    code === 294 ||
    code === 230 ||
    lower.includes('requires pages_') ||
    lower.includes('requires instagram_') ||
    lower.includes('missing permission') ||
    lower.includes('insufficient permissions')
  ) {
    return {
      code: code ?? 200,
      subcode,
      category: 'permission_denied',
      userMessage: 'Missing required Meta permission for this action.',
      actionHint:
        'Reconnect your Meta account in Settings → Channels and keep all requested Page/Instagram permissions enabled.',
      needsReconnect: true,
      retryable: false,
      rawMessage,
    };
  }

  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80004 || code === 80006) {
    return {
      code,
      subcode,
      category: 'rate_limited',
      userMessage: 'Meta temporarily rate-limited requests for this Page/App.',
      actionHint: 'Wait a minute and try again. Avoid rapid bulk posting or repeated manual syncs.',
      needsReconnect: false,
      retryable: true,
      rawMessage,
    };
  }

  if (code === 368 || lower.includes('abusive') || lower.includes('temporarily blocked')) {
    return {
      code: code ?? 368,
      subcode,
      category: 'spam_or_policy',
      userMessage: 'Meta temporarily blocked this action under spam or policy protection.',
      actionHint: 'Vary repetitive captions/replies and pause automated outbound posts briefly.',
      needsReconnect: false,
      retryable: false,
      rawMessage,
    };
  }

  if (
    code === 9004 ||
    code === 2207001 ||
    code === 2207026 ||
    code === 2207052 ||
    lower.includes('only photo or video') ||
    lower.includes('image could not be fetched')
  ) {
    return {
      code,
      subcode,
      category: 'media_error',
      userMessage: 'Meta could not fetch or process the attached image URL.',
      actionHint:
        'Use a public HTTPS JPG/PNG image (Cloudinary CDN recommended rather than local disk uploads).',
      needsReconnect: false,
      retryable: false,
      rawMessage,
    };
  }

  if (
    lower.includes('recipient[id]') ||
    lower.includes('must be a valid id string')
  ) {
    return {
      code: code ?? 100,
      subcode,
      category: 'invalid_request',
      userMessage: 'This contact does not have a valid numeric Meta messaging ID.',
      actionHint:
        'Ask the customer to send a direct message to your Page first, or reply publicly under their comment.',
      needsReconnect: false,
      retryable: false,
      rawMessage,
    };
  }

  if (code === 100 || code === 2018001 || subcode === 2534014 || lower.includes('no matching user')) {
    return {
      code,
      subcode,
      category: 'invalid_request',
      userMessage: 'Meta could not find the target post, comment, or recipient.',
      actionHint: 'The buyer may have deleted their comment/message or blocked the Page.',
      needsReconnect: false,
      retryable: false,
      rawMessage,
    };
  }

  return {
    code,
    subcode,
    category: 'unknown',
    userMessage: rawMessage,
    actionHint: 'Retry in a moment or check Settings → Channels diagnostics.',
    needsReconnect: false,
    retryable: false,
    rawMessage,
  };
}

export function formatMetaErrorMessage(translated: TranslatedMetaError): string {
  const codeTag = translated.code ? ` (#${translated.code})` : '';
  return `${translated.userMessage}${codeTag} ${translated.actionHint}`.trim();
}
