export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '') ||
  'https://news.minds.io.vn';

export const SITE_NAME = 'News Studio';

export function absoluteUrl(path: string): string {
  const trimmed = (path || '').trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (!trimmed.startsWith('/')) return `${SITE_URL}/${trimmed}`;
  return `${SITE_URL}${trimmed}`;
}

/**
 * Decode literal \uXXXX / \xNN escapes that leak in from upstream feeds, CMS
 * payloads or JSON.stringify round-trips (e.g. a title rendered as "it\u2019s").
 * Without this, escapes end up in <title>, meta description and social cards.
 */
export function decodeEscapedUnicode(input: string | null | undefined): string {
  if (!input) return '';
  if (!input.includes('\\')) return input;
  return input
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/** Text that is safe to publish: decoded escapes + collapsed whitespace. */
export function cleanText(input: string | null | undefined): string {
  return decodeEscapedUnicode(input).replace(/\s+/g, ' ').trim();
}

const slugMemo = new Map<string, string>();

export function toSlug(s: string): string {
  if (!s) return '';
  const cached = slugMemo.get(s);
  if (cached !== undefined) return cached;
  const full = decodeEscapedUnicode(s)
    .toLowerCase()
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '');
  let slug = full;
  if (full.length > 80) {
    const sliced = full.slice(0, 80);
    const lastDash = sliced.lastIndexOf('-');
    slug = (lastDash >= 40 ? sliced.slice(0, lastDash) : sliced).replace(/-+$/g, '');
  }
  if (slugMemo.size >= 4096) slugMemo.clear();
  slugMemo.set(s, slug);
  return slug;
}

/** Route segments that are NOT article categories (legacy / duplicate paths). */
export const NON_ARTICLE_SEGMENTS = new Set(['bai-viet', 'blog', 'tag']);

export const VALID_ARTICLE_CATEGORIES = new Set([
  'world',
  'tech',
  'blockchain',
  'game',
  'finance',
  'lifestyle',
  'sports',
  'entertainment',
  'education',
  'science',
]);

export const CATEGORY_LABELS: Record<string, { vi: string; en: string }> = {
  world: { vi: 'Thời Sự', en: 'World' },
  tech: { vi: 'Công Nghệ', en: 'Tech' },
  blockchain: { vi: 'Blockchain', en: 'Web3' },
  game: { vi: 'Esports', en: 'Gaming' },
  finance: { vi: 'Tài Chính', en: 'Markets' },
  lifestyle: { vi: 'Đời Sống', en: 'Lifestyle' },
  sports: { vi: 'Thể Thao', en: 'Sports' },
  entertainment: { vi: 'Giải Trí', en: 'Showbiz' },
  education: { vi: 'Giáo Dục', en: 'Campus' },
  science: { vi: 'Khoa Học', en: 'Science' },
};

export function getCategoryLabel(category: string, locale = 'vi'): string {
  const key = (category || '').toLowerCase().trim();
  const entry = CATEGORY_LABELS[key];
  if (!entry) return category;
  return locale === 'en' ? entry.en : entry.vi;
}

export function sanitizeCategory(category: unknown, fallback = 'tech'): string {
  const c = typeof category === 'string' ? category.toLowerCase().trim() : '';
  return VALID_ARTICLE_CATEGORIES.has(c) ? c : fallback;
}

/**
 * Defense-in-depth normalizer for AutoSEO / LLM markdown payloads and stored
 * article content:
 * - Decodes literal \uXXXX / \xNN and escaped \n sequences
 * - Strips stray ```markdown / ``` wrapper fences while keeping real code blocks
 * - Cleans duplicated heading markers (## ## ..., ### ### ...) and H2:/H3: prefixes
 * - Strips leaked trailing Meta Description / Meta Title blocks
 */
export function normalizeArticleMarkdown(input: string | null | undefined): string {
  if (!input) return '';
  let s = decodeEscapedUnicode(String(input)).replace(/^\uFEFF/, '');
  if (!s.includes('\n') && s.includes('\\n')) {
    s = s
      .replace(/\\r\\n/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\\r/g, '\r')
      .replace(/\\"/g, '"');
    s = decodeEscapedUnicode(s);
  }
  s = s.replace(/\r\n?/g, '\n');
  s = s.replace(/^---\n[\s\S]*?\n---\n*/m, '');
  s = s.replace(/\bclassName\s*=/g, 'class=');

  const rawLines = s.split('\n');
  const out: string[] = [];
  let inRealCodeBlock = false;
  let inMarkdownWrapper = false;
  let skipNextEmptyMetaBody = false;

  for (let idx = 0; idx < rawLines.length; idx++) {
    let line = rawLines[idx];
    const trimmed = line.trim();

    if (skipNextEmptyMetaBody) {
      if (!trimmed) continue;
      skipNextEmptyMetaBody = false;
      // Only drop a single non-heading line immediately following an empty "Meta Description:" header
      if (!trimmed.startsWith('#') && !trimmed.startsWith('-') && !trimmed.startsWith('*')) {
        continue;
      }
    }

    // Strip ```markdown / ```md / ```html wrapper fences and unmatched closing ``` fences
    if (/^```(?:markdown|md|html)\s*$/i.test(trimmed)) {
      inMarkdownWrapper = true;
      continue;
    }
    if (/^```\s*$/.test(trimmed)) {
      if (inRealCodeBlock) {
        inRealCodeBlock = false;
        out.push(line);
      } else if (inMarkdownWrapper) {
        inMarkdownWrapper = false;
      }
      // Stray unmatched ``` fence -> drop it
      continue;
    }
    if (/^```[a-z0-9_-]+/i.test(trimmed)) {
      inRealCodeBlock = true;
      out.push(line);
      continue;
    }

    if (!inRealCodeBlock) {
      // Strip leaked LLM Meta Description / Meta Title / SEO Title lines
      const metaMatch = trimmed.match(/^(?:\*\*|__)?(?:Meta\s*Description|Meta\s*Title|SEO\s*Title)(?:\*\*|__)?\s*:(?:\*\*|__)?\s*(.*)$/i);
      if (metaMatch) {
        if (!metaMatch[1] || !metaMatch[1].trim()) {
          skipNextEmptyMetaBody = true;
        }
        // Drop a trailing horizontal rule immediately preceding the leaked meta line
        while (out.length > 0 && (out[out.length - 1].trim() === '' || out[out.length - 1].trim() === '---')) {
          if (out[out.length - 1].trim() === '---') {
            out.pop();
            break;
          }
          out.pop();
        }
        continue;
      }

      // Normalize heading prefixes: "## ## Heading", "### ### 1. ...", "## H2: Heading"
      const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        const hashes = headingMatch[1];
        let text = headingMatch[2].trim();
        text = text.replace(/^(?:#{1,6}\s+)+/, '').replace(/^H[1-6]\s*:\s*/i, '').trim();
        if (!text) continue;
        line = `${hashes} ${text}`;
      }
    }

    out.push(line);
  }

  return out.join('\n').trim();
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

export function formatNewsSeoTitle(
  rawTitle: string | null | undefined,
  brandSuffix = SITE_NAME,
  maxLen = 60
): { absoluteTitle: string; cleanHeadline: string } {
  const cleanHeadline = cleanText(rawTitle)
    .replace(/\s*\|\s*News Studio\s*$/i, '')
    .trim();
  if (!cleanHeadline) {
    return { absoluteTitle: brandSuffix, cleanHeadline: brandSuffix };
  }
  const withBrand = `${cleanHeadline} | ${brandSuffix}`;
  if (withBrand.length <= maxLen) {
    return { absoluteTitle: withBrand, cleanHeadline };
  }
  if (cleanHeadline.length <= maxLen) {
    return { absoluteTitle: cleanHeadline, cleanHeadline };
  }
  const sliced = cleanHeadline.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  const base = (lastSpace >= Math.floor(maxLen * 0.5) ? sliced.slice(0, lastSpace) : sliced)
    .replace(/[,:;|\-–—\s]+$/, '')
    .trim();
  return { absoluteTitle: base || sliced.trim(), cleanHeadline };
}

const HOTLINK_BLOCKED_HOSTS = /(^|\.)(?:vnecdn\.net|vnexpress\.net)$/i;

/** Kiểm tra host ảnh nguồn thường chặn hotlink/crawler xã hội (HTTP 403). */
export function isHotlinkBlockedHost(url: string | null | undefined): boolean {
  const raw = (url || '').trim();
  if (!raw || raw.startsWith('/')) return false;
  try {
    const host = new URL(raw.startsWith('//') ? `https:${raw}` : raw).hostname;
    return HOTLINK_BLOCKED_HOSTS.test(host);
  } catch {
    return false;
  }
}

/** Trả URL og:image an toàn cho Facebook/Zalo/X; tự fallback sang /api/og nếu host chặn hotlink. */
export function resolveOgImageUrl(
  rawThumb: string | null | undefined,
  title: string,
  category = 'TIN TỨC'
): string {
  const cleaned = cleanText(rawThumb).replace(/&#0*38;/gi, '&').replace(/&amp;/gi, '&');
  if (!cleaned || isHotlinkBlockedHost(cleaned)) {
    const params = new URLSearchParams({
      title: cleanText(title).slice(0, 120) || SITE_NAME,
      category: cleanText(category).toUpperCase().slice(0, 30) || 'TIN TỨC',
    });
    return `${SITE_URL}/api/og?${params.toString()}`;
  }
  return absoluteUrl(cleaned);
}
