export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '') ||
  'https://news.minds.io.vn';

export const SITE_NAME = 'News Studio';

export function absoluteUrl(path: string): string {
  if (!path.startsWith('/')) return `${SITE_URL}/${path}`;
  return `${SITE_URL}${path}`;
}

/**
 * Decode literal \uXXXX / \xNN escapes that leak in from upstream feeds, CMS
 * payloads or JSON.stringify round-trips (e.g. a title rendered as "it\u2019s").
 * Without this, escapes end up in <title>, meta description and social cards.
 */
export function decodeEscapedUnicode(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/** Text that is safe to publish: decoded escapes + collapsed whitespace. */
export function cleanText(input: string | null | undefined): string {
  return decodeEscapedUnicode(input).replace(/\s+/g, ' ').trim();
}

export function toSlug(s: string): string {
  if (!s) return '';
  return decodeEscapedUnicode(s)
    .toLowerCase()
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '')
    .slice(0, 80);
}

/** Route segments that are NOT article categories (legacy / duplicate paths). */
export const NON_ARTICLE_SEGMENTS = new Set(['bai-viet', 'blog', 'tag']);

/**
 * Legacy AutoSEO boilerplate produced during early news-ingest.
 * Keep pages live, but noindex/exclude from sitemaps until regenerated.
 */
export const LEGACY_BOILERPLATE_SIGNATURES = [
  'Bài viết tóm lược bối cảnh, điểm chính và tác động thực tiễn',
  'đang thu hút chú ý và cần được theo dõi qua nguồn thông tin đáng tin cậy',
];

export function isLegacyBoilerplateContent(input: string | null | undefined): boolean {
  const text = cleanText(input);
  if (!text) return false;
  let hits = 0;
  for (const sig of LEGACY_BOILERPLATE_SIGNATURES) {
    if (text.includes(sig)) hits++;
  }
  return hits >= 1;
}


/**
 * Legacy AutoSEO boilerplate produced during early news-ingest.
 * Keep pages live, but noindex/exclude from sitemaps until regenerated.
 */
export const LEGACY_BOILERPLATE_SIGNATURES = [
  'Bài viết tóm lược bối cảnh, điểm chính và tác động thực tiễn',
  'đang thu hút chú ý và cần được theo dõi qua nguồn thông tin đáng tin cậy',
];

export function isLegacyBoilerplateContent(input: string | null | undefined): boolean {
  const text = cleanText(input);
  if (!text) return false;
  let hits = 0;
  for (const sig of LEGACY_BOILERPLATE_SIGNATURES) {
    if (text.includes(sig)) hits++;
  }
  return hits >= 1;
}


/**
 * Legacy AutoSEO boilerplate produced during early news-ingest.
 * Keep pages live, but noindex/exclude from sitemaps until regenerated.
 */
export const LEGACY_BOILERPLATE_SIGNATURES = [
  'Bài viết tóm lược bối cảnh, điểm chính và tác động thực tiễn',
  'đang thu hút chú ý và cần được theo dõi qua nguồn thông tin đáng tin cậy',
];

export function isLegacyBoilerplateContent(input: string | null | undefined): boolean {
  const text = cleanText(input);
  if (!text) return false;
  let hits = 0;
  for (const sig of LEGACY_BOILERPLATE_SIGNATURES) {
    if (text.includes(sig)) hits++;
  }
  return hits >= 1;
}


export function escapeJsonLd(json: string): string {
  // Ngăn break-out khỏi <script>: </script> / <!-- trong title/content
  return json.replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

export function smartTruncate(text: string | null | undefined, maxLength: number = 155): string {
  if (!text) return '';
  if (text.length <= maxLength) return text;

  const sliced = text.slice(0, maxLength);
  const lastPunctuationOrSpace = Math.max(
    sliced.lastIndexOf(' '),
    sliced.lastIndexOf('.'),
    sliced.lastIndexOf(','),
    sliced.lastIndexOf('!'),
    sliced.lastIndexOf('?')
  );

  if (lastPunctuationOrSpace > 0) {
    const base = sliced.slice(0, lastPunctuationOrSpace).trim();
    return base.replace(/[.,!?]+$/, '') + '...';
  }

  return sliced.trim() + '...';
}
