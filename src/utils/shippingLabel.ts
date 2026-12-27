export const CODE39_PATTERNS: Record<string, string> = {
  '0': 'nnnwwnwnn',
  '1': 'wnnwnnnnw',
  '2': 'nnwwnnnnw',
  '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn',
  '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw',
  B: 'nnwnnwnnw',
  C: 'wnwnnwnnn',
  D: 'nnnnwwnnw',
  E: 'wnnnwwnnn',
  F: 'nnwnwwnnn',
  G: 'nnnnnwwnw',
  H: 'wnnnnwwnn',
  I: 'nnwnnwwnn',
  J: 'nnnnwwwnn',
  K: 'wnnnnnnww',
  L: 'nnwnnnnww',
  M: 'wnwnnnnwn',
  N: 'nnnnwnnww',
  O: 'wnnnwnnwn',
  P: 'nnwnwnnwn',
  Q: 'nnnnnnwww',
  R: 'wnnnnnwwn',
  S: 'nnwnnnwwn',
  T: 'nnnnwnwwn',
  U: 'wwnnnnnnw',
  V: 'nwwnnnnnw',
  W: 'wwwnnnnnn',
  X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw',
  '.': 'wwnnnnwnn',
  ' ': 'nwwnnnwnn',
  $: 'nwnwnwnnn',
  '/': 'nwnwnnnwn',
  '+': 'nwnnnwnwn',
  '%': 'nnnwnwnwn',
  '*': 'nwnnwnwnn',
};

export interface Code39BarcodeData {
  value: string;
  bars: Array<{ x: number; w: number }>;
  totalWidth: number;
}

export function sanitizeCode39Value(raw: string): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/\*/g, '')
    .split('')
    .filter((ch) => Boolean(CODE39_PATTERNS[ch]))
    .join('')
    .trim();
}

export function encodeCode39Bars(rawValue: string): Code39BarcodeData | null {
  const sanitized = sanitizeCode39Value(rawValue);
  if (!sanitized) return null;

  const full = `*${sanitized}*`;
  const narrow = 1;
  const wide = 2.6;
  const gap = 1;
  const bars: Array<{ x: number; w: number }> = [];
  let cursor = 0;

  for (let i = 0; i < full.length; i += 1) {
    const pattern = CODE39_PATTERNS[full[i]];
    if (!pattern) continue;
    for (let j = 0; j < pattern.length; j += 1) {
      const width = pattern[j] === 'w' ? wide : narrow;
      if (j % 2 === 0) {
        bars.push({ x: cursor, w: width });
      }
      cursor += width;
    }
    if (i < full.length - 1) {
      cursor += gap;
    }
  }

  return {
    value: sanitized,
    bars,
    totalWidth: cursor,
  };
}

export function buildCode39SvgMarkup(rawValue: string, height = 44): string {
  const encoded = encodeCode39Bars(rawValue);
  if (!encoded) return '';
  const rects = encoded.bars
    .map(
      (b) =>
        `<rect x="${b.x.toFixed(2)}" y="0" width="${b.w.toFixed(2)}" height="${height}" fill="#000000" />`
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${encoded.totalWidth.toFixed(2)} ${height}" width="100%" height="${height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Barcode ${encoded.value}">${rects}</svg>`;
}
