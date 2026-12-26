/**
 * Shared product color swatch utilities.
 * Pure TypeScript (no React or browser-only imports) so it can be reused by
 * UI components, server routes, comment auto-reply matching, and Node tests.
 */

export interface ColorPreset {
  label: string;
  hex: string;
}

export interface ParsedColorToken {
  label: string;
  hex: string;
  raw: string;
  isCustomHex: boolean;
}

export const COLOR_PRESETS: ColorPreset[] = [
  { label: 'Black', hex: '#18181B' },
  { label: 'White', hex: '#FFFFFF' },
  { label: 'Off White', hex: '#F5F2EB' },
  { label: 'Grey', hex: '#94A3B8' },
  { label: 'Charcoal', hex: '#334155' },
  { label: 'Navy', hex: '#1E3A5F' },
  { label: 'Blue', hex: '#2563EB' },
  { label: 'Sky Blue', hex: '#7DD3FC' },
  { label: 'Teal', hex: '#0F766E' },
  { label: 'Olive', hex: '#556B2F' },
  { label: 'Sage', hex: '#9CAF88' },
  { label: 'Forest', hex: '#166534' },
  { label: 'Red', hex: '#DC2626' },
  { label: 'Maroon', hex: '#7F1D1D' },
  { label: 'Pink', hex: '#EC4899' },
  { label: 'Baby Pink', hex: '#FBCFE8' },
  { label: 'Mustard', hex: '#D97706' },
  { label: 'Yellow', hex: '#EAB308' },
  { label: 'Orange', hex: '#EA580C' },
  { label: 'Peach', hex: '#FDBA74' },
  { label: 'Cream', hex: '#FFFDD0' },
  { label: 'Beige', hex: '#D6C7B2' },
  { label: 'Sand', hex: '#C8B69E' },
  { label: 'Khaki', hex: '#A89F74' },
  { label: 'Brown', hex: '#78350F' },
  { label: 'Terracotta', hex: '#C26B4A' },
  { label: 'Purple', hex: '#7C3AED' },
  { label: 'Lavender', hex: '#C4B5FD' },
  { label: 'Gold', hex: '#CA8A04' },
  { label: 'Silver', hex: '#CBD5E1' },
];

const DEFAULT_FALLBACK_HEX = '#94A3B8';
const STRICT_HEX_RE = /^#[0-9a-fA-F]{6}$/;
const SHORT_HEX_RE = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/;

/** Normalized lookup table from color name / alias -> { label, hex }. */
const COLOR_LOOKUP: Map<string, ColorPreset> = new Map();

for (const preset of COLOR_PRESETS) {
  COLOR_LOOKUP.set(preset.label.toLowerCase(), preset);
}

const COLOR_ALIASES: Array<[string, ColorPreset]> = [
  ['gray', { label: 'Grey', hex: '#94A3B8' }],
  ['charcoal grey', { label: 'Charcoal', hex: '#334155' }],
  ['dark grey', { label: 'Charcoal', hex: '#334155' }],
  ['dark gray', { label: 'Charcoal', hex: '#334155' }],
  ['light grey', { label: 'Silver', hex: '#CBD5E1' }],
  ['light gray', { label: 'Silver', hex: '#CBD5E1' }],
  ['navy blue', { label: 'Navy', hex: '#1E3A5F' }],
  ['dark blue', { label: 'Navy', hex: '#1E3A5F' }],
  ['royal blue', { label: 'Blue', hex: '#2563EB' }],
  ['light blue', { label: 'Sky Blue', hex: '#7DD3FC' }],
  ['olive green', { label: 'Olive', hex: '#556B2F' }],
  ['sage green', { label: 'Sage', hex: '#9CAF88' }],
  ['forest green', { label: 'Forest', hex: '#166534' }],
  ['dark green', { label: 'Forest', hex: '#166534' }],
  ['green', { label: 'Green', hex: '#16A34A' }],
  ['mint', { label: 'Mint', hex: '#86EFAC' }],
  ['burgundy', { label: 'Maroon', hex: '#7F1D1D' }],
  ['wine', { label: 'Maroon', hex: '#7F1D1D' }],
  ['crimson', { label: 'Red', hex: '#DC2626' }],
  ['rose', { label: 'Pink', hex: '#EC4899' }],
  ['ivory', { label: 'Off White', hex: '#F5F2EB' }],
  ['offwhite', { label: 'Off White', hex: '#F5F2EB' }],
  ['off-white', { label: 'Off White', hex: '#F5F2EB' }],
  ['tan', { label: 'Sand', hex: '#C8B69E' }],
  ['camel', { label: 'Sand', hex: '#C8B69E' }],
  ['chocolate', { label: 'Brown', hex: '#78350F' }],
  ['coffee', { label: 'Brown', hex: '#78350F' }],
  ['espresso', { label: 'Brown', hex: '#4A2511' }],
  ['rust', { label: 'Terracotta', hex: '#C26B4A' }],
  ['coral', { label: 'Coral', hex: '#F97316' }],
  ['lilac', { label: 'Lavender', hex: '#C4B5FD' }],
  ['violet', { label: 'Purple', hex: '#7C3AED' }],
  ['indigo', { label: 'Indigo', hex: '#4338CA' }],
  ['denim', { label: 'Denim', hex: '#3B5998' }],
  ['natural', { label: 'Beige', hex: '#D6C7B2' }],
  ['nude', { label: 'Beige', hex: '#D6C7B2' }],
  ['bronze', { label: 'Bronze', hex: '#A16207' }],
  ['copper', { label: 'Copper', hex: '#B45309' }],
  ['rose gold', { label: 'Rose Gold', hex: '#E1A49D' }],
  ['emerald', { label: 'Emerald', hex: '#059669' }],
  ['turquoise', { label: 'Turquoise', hex: '#0D9488' }],
  ['cyan', { label: 'Cyan', hex: '#06B6D4' }],
  ['magenta', { label: 'Magenta', hex: '#DB2777' }],
  ['crimson red', { label: 'Red', hex: '#DC2626' }],
  // Nepali / Romanized color aliases
  ['kalo', { label: 'Black', hex: '#18181B' }],
  ['seto', { label: 'White', hex: '#FFFFFF' }],
  ['rato', { label: 'Red', hex: '#DC2626' }],
  ['nilo', { label: 'Blue', hex: '#2563EB' }],
  ['hariyo', { label: 'Green', hex: '#16A34A' }],
  ['pahelo', { label: 'Yellow', hex: '#EAB308' }],
  ['gulabi', { label: 'Pink', hex: '#EC4899' }],
  ['kharani', { label: 'Grey', hex: '#94A3B8' }],
  ['kailo', { label: 'Brown', hex: '#78350F' }],
  ['suntala', { label: 'Orange', hex: '#EA580C' }],
  ['baijani', { label: 'Purple', hex: '#7C3AED' }],
];

for (const [alias, preset] of COLOR_ALIASES) {
  if (!COLOR_LOOKUP.has(alias)) {
    COLOR_LOOKUP.set(alias, preset);
  }
}

export function normalizeHex(hex: string | undefined | null): string | null {
  if (!hex || typeof hex !== 'string') return null;
  const trimmed = hex.trim();
  if (STRICT_HEX_RE.test(trimmed)) return trimmed.toUpperCase();
  const shortMatch = SHORT_HEX_RE.exec(trimmed);
  if (shortMatch) {
    return `#${shortMatch[1]}${shortMatch[1]}${shortMatch[2]}${shortMatch[2]}${shortMatch[3]}${shortMatch[3]}`.toUpperCase();
  }
  return null;
}

/**
 * Checks whether a swatch color is visually light so borders/checkmarks stay visible.
 */
export function isLightSwatchHex(hex: string): boolean {
  const norm = normalizeHex(hex);
  if (!norm) return false;
  const r = parseInt(norm.slice(1, 3), 16);
  const g = parseInt(norm.slice(3, 5), 16);
  const b = parseInt(norm.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.78;
}

/**
 * Looks up a known color preset or alias by exact label or keyword contained in the text.
 */
export function resolveColorSwatchFromName(name: string): ColorPreset | null {
  const cleaned = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!cleaned) return null;

  const exact = COLOR_LOOKUP.get(cleaned);
  if (exact) return exact;

  // Try matching longest known color phrase as a whole word/phrase inside `cleaned`
  let bestMatch: { keyLen: number; preset: ColorPreset } | null = null;
  for (const [key, preset] of COLOR_LOOKUP.entries()) {
    if (key.length < 3) continue;
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
    if (re.test(cleaned)) {
      if (!bestMatch || key.length > bestMatch.keyLen) {
        bestMatch = { keyLen: key.length, preset };
      }
    }
  }
  return bestMatch ? bestMatch.preset : null;
}

/**
 * Parses a stored color token ("Navy Blue" or "Terracotta|#C26B4A") into display metadata.
 */
export function parseColorToken(raw: string): ParsedColorToken {
  const str = String(raw || '').trim();
  if (!str) {
    return { label: '', hex: DEFAULT_FALLBACK_HEX, raw: '', isCustomHex: false };
  }
  const pipeIdx = str.lastIndexOf('|');
  if (pipeIdx > 0) {
    const label = str.slice(0, pipeIdx).trim();
    const maybeHex = normalizeHex(str.slice(pipeIdx + 1));
    if (label && maybeHex) {
      return {
        label,
        hex: maybeHex,
        raw: `${label}|${maybeHex}`,
        isCustomHex: true,
      };
    }
  }

  const matched = resolveColorSwatchFromName(str);
  return {
    label: str,
    hex: matched ? matched.hex : DEFAULT_FALLBACK_HEX,
    raw: str,
    isCustomHex: false,
  };
}

/**
 * Formats a color label (and optional custom hex) into a canonical token <= 40 chars.
 * Stores plain label when it matches the preset hex to keep Firestore data tidy.
 */
export function formatColorToken(label: string, hex?: string): string {
  const cleanLabel = String(label || '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  if (!cleanLabel) return '';

  const normHex = normalizeHex(hex);
  if (!normHex) return cleanLabel;

  const exactPreset = COLOR_LOOKUP.get(cleanLabel.toLowerCase());
  if (exactPreset && exactPreset.hex.toUpperCase() === normHex) {
    return cleanLabel;
  }

  const combined = `${cleanLabel}|${normHex}`;
  if (combined.length <= 40) return combined;
  return `${cleanLabel.slice(0, 32).trim()}|${normHex}`;
}

/**
 * Sanitizes an unknown input into a deduplicated list of color tokens (max 15, each 1..40 chars).
 */
export function sanitizeColorsList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seenLabels = new Set<string>();
  const out: string[] = [];

  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const parsed = parseColorToken(trimmed);
    if (!parsed.label) continue;

    const dedupeKey = parsed.label.toLowerCase();
    if (seenLabels.has(dedupeKey)) continue;
    seenLabels.add(dedupeKey);

    const token = parsed.isCustomHex
      ? formatColorToken(parsed.label, parsed.hex)
      : parsed.label.slice(0, 40).trim();
    if (token.length >= 1 && token.length <= 40) {
      out.push(token);
    }
    if (out.length >= 15) break;
  }

  return out;
}

/**
 * Returns comma-separated display labels for captions, AI prompts, and summaries.
 */
export function formatColorLabels(colors?: string[]): string {
  if (!Array.isArray(colors) || colors.length === 0) return '';
  return colors
    .map((c) => parseColorToken(c).label)
    .filter(Boolean)
    .join(', ');
}

/**
 * Combines selected color label and size/variant label into the canonical option string
 * stored in OrderItem.variant and CheckoutSubmission.selectedVariant ("Color / Size").
 */
export function combineOptionSelection(color?: string, variant?: string): string {
  const cLabel = color ? parseColorToken(color).label : '';
  const vLabel = String(variant || '').trim();
  if (cLabel && vLabel) return `${cLabel} / ${vLabel}`;
  return cLabel || vLabel;
}

/**
 * Splits a URL `?v=` or stored option string into matching { color, variant } selections.
 */
export function splitInitialOption(
  initial: string | undefined | null,
  colors: string[],
  variants: string[],
): { color: string; variant: string } {
  const parsedColors = sanitizeColorsList(colors).map(parseColorToken);
  const cleanVariants = Array.isArray(variants)
    ? variants.map((v) => String(v || '').trim()).filter(Boolean)
    : [];

  const raw = String(initial || '').trim();
  const findColorLabel = (token: string): string => {
    const low = token.trim().toLowerCase();
    if (!low) return '';
    const exact = parsedColors.find((c) => c.label.toLowerCase() === low);
    if (exact) return exact.label;
    const partial = parsedColors.find(
      (c) => low.includes(c.label.toLowerCase()) || c.label.toLowerCase().includes(low),
    );
    return partial ? partial.label : '';
  };

  const findVariantLabel = (token: string): string => {
    const low = token.trim().toLowerCase();
    if (!low) return '';
    const exact = cleanVariants.find((v) => v.toLowerCase() === low);
    if (exact) return exact;
    return '';
  };

  let matchedColor = '';
  let matchedVariant = '';

  if (raw) {
    // Exact full-string match first
    matchedColor = findColorLabel(raw);
    matchedVariant = findVariantLabel(raw);

    // Split on common combo delimiters ("Sage / L", "Sage - L", "Sage, L")
    if ((!matchedColor || !matchedVariant) && /[/,|]|\s-\s/.test(raw)) {
      const parts = raw
        .split(/\s*(?:[/,|]|-)\s*/)
        .map((p) => p.trim())
        .filter(Boolean);
      for (const part of parts) {
        if (!matchedColor) matchedColor = findColorLabel(part);
        if (!matchedVariant) matchedVariant = findVariantLabel(part);
      }
    }

    // Fallback: check individual words for size tokens alongside a color label
    if (!matchedVariant && cleanVariants.length > 0) {
      const lowRaw = raw.toLowerCase();
      const found = cleanVariants.find((v) => {
        const esc = v.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(?:^|[^a-z0-9])${esc}(?:$|[^a-z0-9])`, 'i').test(lowRaw);
      });
      if (found) matchedVariant = found;
    }
  }

  return {
    color: matchedColor || parsedColors[0]?.label || '',
    variant: matchedVariant || cleanVariants[0] || '',
  };
}

/**
 * Resolves a color swatch dot from a stored order/receipt option string such as
 * "Sage / L", "Terracotta", or "Navy Blue - XL". Checks productColors first so custom
 * hex values always win, then falls back to the built-in color dictionary.
 */
export function resolveColorSwatchFromOption(
  optionText: string | undefined | null,
  productColors?: string[],
): ColorPreset | null {
  const raw = String(optionText || '').trim();
  if (!raw) return null;

  const segments = raw
    .split(/\s*(?:[/,|]|\s-\s)\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const candidates = [raw, ...segments];

  if (Array.isArray(productColors) && productColors.length > 0) {
    const parsedList = sanitizeColorsList(productColors).map(parseColorToken);
    for (const candidate of candidates) {
      const low = candidate.toLowerCase();
      const exact = parsedList.find((p) => p.label.toLowerCase() === low);
      if (exact) return { label: exact.label, hex: exact.hex };
    }
    for (const p of parsedList) {
      const esc = p.label.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (esc && new RegExp(`(?:^|[^a-z0-9])${esc}(?:$|[^a-z0-9])`, 'i').test(raw)) {
        return { label: p.label, hex: p.hex };
      }
    }
  }

  for (const seg of segments) {
    const exactPreset = COLOR_LOOKUP.get(seg.toLowerCase());
    if (exactPreset) return exactPreset;
  }

  return resolveColorSwatchFromName(raw);
}
