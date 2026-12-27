export type CourierProviderId = 'pathao' | 'ncm' | 'upaya';

export interface PathaoSmartPasteResult {
  apiKey?: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
  username?: string;
  password?: string;
  pathaoStoreId?: string;
  detectedCount: number;
}

export const COURIER_PROVIDER_IDS: readonly CourierProviderId[] = ['pathao', 'ncm', 'upaya'] as const;

export function isCourierProviderId(value: unknown): value is CourierProviderId {
  return value === 'pathao' || value === 'ncm' || value === 'upaya';
}

function stripQuotes(val: string): string {
  const trimmed = val.trim().replace(/,$/, '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Pure parser that extracts Pathao merchant API credentials from multi-line
 * portal snippets, .env blocks, or JSON objects without sending anything to a server.
 */
export function parsePathaoSmartPaste(raw: string): PathaoSmartPasteResult {
  const result: PathaoSmartPasteResult = { detectedCount: 0 };
  if (!raw || typeof raw !== 'string') return result;

  const text = raw.trim();
  if (!text) return result;

  const assign = (field: keyof Omit<PathaoSmartPasteResult, 'detectedCount'>, value: string) => {
    const clean = stripQuotes(value);
    if (!clean) return;
    if (!result[field]) {
      result[field] = clean;
    }
  };

  if (text.startsWith('{') && text.endsWith('}')) {
    try {
      const obj = JSON.parse(text) as Record<string, unknown>;
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v !== 'string' && typeof v !== 'number') continue;
        const key = k.toLowerCase().replace(/[^a-z0-9]/g, '');
        const val = String(v).trim();
        if (!val) continue;
        if (
          key === 'apikey' ||
          key === 'accesstoken' ||
          key === 'pathaoapikey' ||
          key === 'pathaoaccesstoken' ||
          key === 'token'
        ) {
          assign('apiKey', val);
        } else if (key === 'refreshtoken' || key === 'pathaorefreshtoken') {
          assign('refreshToken', val);
        } else if (key === 'clientid' || key === 'pathaoclientid') {
          assign('clientId', val);
        } else if (key === 'clientsecret' || key === 'pathaoclientsecret' || key === 'secret') {
          assign('clientSecret', val);
        } else if (
          key === 'username' ||
          key === 'email' ||
          key === 'accountemail' ||
          key === 'pathaousername'
        ) {
          assign('username', val);
        } else if (key === 'password' || key === 'pathaopassword') {
          assign('password', val);
        } else if (key === 'storeid' || key === 'pathaostoreid') {
          assign('pathaoStoreId', val);
        }
      }
    } catch {
      // Fall through to line-by-line parsing
    }
  }

  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) continue;

    const kvMatch = trimmed.match(/^["']?([a-zA-Z0-9_\s-]+?)["']?\s*[:=]\s*(.+)$/);
    if (kvMatch) {
      const normKey = kvMatch[1].toLowerCase().replace(/[^a-z0-9]/g, '');
      const val = stripQuotes(kvMatch[2]);
      if (!val) continue;

      if (
        normKey === 'apikey' ||
        normKey === 'accesstoken' ||
        normKey === 'pathaoapikey' ||
        normKey === 'pathaoaccesstoken' ||
        normKey === 'bearertoken'
      ) {
        assign('apiKey', val);
      } else if (normKey === 'refreshtoken' || normKey === 'pathaorefreshtoken') {
        assign('refreshToken', val);
      } else if (normKey === 'clientid' || normKey === 'pathaoclientid' || normKey === 'appkey') {
        assign('clientId', val);
      } else if (
        normKey === 'clientsecret' ||
        normKey === 'pathaoclientsecret' ||
        normKey === 'secretkey' ||
        normKey === 'secret'
      ) {
        assign('clientSecret', val);
      } else if (
        normKey === 'username' ||
        normKey === 'email' ||
        normKey === 'accountemail' ||
        normKey === 'merchantemail' ||
        normKey === 'loginemail' ||
        normKey === 'pathaousername'
      ) {
        assign('username', val);
      } else if (
        normKey === 'password' ||
        normKey === 'pass' ||
        normKey === 'merchantpassword' ||
        normKey === 'pathaopassword'
      ) {
        assign('password', val);
      } else if (normKey === 'storeid' || normKey === 'pickupstoreid' || normKey === 'pathaostoreid') {
        assign('pathaoStoreId', val);
      }
      continue;
    }

    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      assign('username', trimmed);
    }
  }

  let count = 0;
  if (result.apiKey) count += 1;
  if (result.refreshToken) count += 1;
  if (result.clientId) count += 1;
  if (result.clientSecret) count += 1;
  if (result.username) count += 1;
  if (result.password) count += 1;
  if (result.pathaoStoreId) count += 1;
  result.detectedCount = count;

  return result;
}

/**
 * Removes accidental raw bearer/token strings from upstream error messages
 * before returning them to the browser.
 */
export function sanitizeCourierError(message: string, fallback: string): string {
  const raw = typeof message === 'string' ? message.trim() : '';
  if (!raw) return fallback;
  const cleaned = raw
    .replace(/(bearer|token|key)\s+[a-zA-Z0-9._~+/=-]{12,}/gi, '$1 [redacted]')
    .replace(/[a-zA-Z0-9_-]{32,}/g, (m) => (m.includes('-') ? m : '[redacted]'))
    .slice(0, 220);
  return cleaned || fallback;
}
