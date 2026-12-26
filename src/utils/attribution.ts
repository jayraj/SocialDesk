export interface CapturedAttribution {
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  referralCode: string;
  landingPath: string;
}

const ATTRIBUTION_STORAGE_KEY = 'socialdesk_signup_attribution';

function clampField(value: string | null | undefined, maxLen: number): string {
  return (value ?? '').trim().slice(0, maxLen);
}

export function captureAttributionFromUrl(): void {
  if (typeof window === 'undefined') return;
  try {
    const params = new URLSearchParams(window.location.search);
    const utmSource = clampField(params.get('utm_source'), 80);
    const utmMedium = clampField(params.get('utm_medium'), 80);
    const utmCampaign = clampField(params.get('utm_campaign'), 120);
    const referralCode = clampField(params.get('ref') || params.get('referral'), 80);

    // Only overwrite when URL carries attribution params or nothing is stored yet
    const hasSignal = Boolean(utmSource || utmMedium || utmCampaign || referralCode);
    const existingRaw = window.sessionStorage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (!hasSignal && existingRaw) return;

    const payload: CapturedAttribution = {
      utmSource: utmSource || (existingRaw ? '' : 'direct'),
      utmMedium,
      utmCampaign,
      referralCode,
      landingPath: clampField(window.location.pathname || '/', 160),
    };
    window.sessionStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage unavailability
  }
}

export function peekCapturedAttribution(): CapturedAttribution | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CapturedAttribution>;
    return {
      utmSource: clampField(parsed.utmSource, 80) || 'direct',
      utmMedium: clampField(parsed.utmMedium, 80),
      utmCampaign: clampField(parsed.utmCampaign, 120),
      referralCode: clampField(parsed.referralCode, 80),
      landingPath: clampField(parsed.landingPath, 160) || '/',
    };
  } catch {
    return null;
  }
}

export function consumeCapturedAttribution(): CapturedAttribution {
  const existing = peekCapturedAttribution();
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(ATTRIBUTION_STORAGE_KEY);
    } catch {
      // Ignore storage unavailability
    }
  }
  return (
    existing ?? {
      utmSource: 'direct',
      utmMedium: '',
      utmCampaign: '',
      referralCode: '',
      landingPath: '/',
    }
  );
}
