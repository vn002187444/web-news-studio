import postsIndex from '../data/posts-index.json';
import { sanitizeCategory, VALID_ARTICLE_CATEGORIES } from './site';

const LEGACY_ARTICLE_PATH_RE = /^\/(?:(vi|en)\/)?(?:bai-viet|blog)\/([^/]+)\/?$/i;
const SANITY_LOOKUP_TIMEOUT_MS = 2500;
const CACHE_TTL_MS = 5 * 60 * 1000;

interface CacheEntry {
  category: string;
  expiresAt: number;
}

const categoryCache = new Map<string, CacheEntry>();
let localSlugCategoryMap: Map<string, string> | null = null;

function getLocalSlugCategoryMap(): Map<string, string> {
  if (localSlugCategoryMap) return localSlugCategoryMap;
  const map = new Map<string, string>();
  for (const entry of postsIndex as Array<{ slug?: string; meta?: { category?: string } }>) {
    if (entry?.slug && entry?.meta?.category) {
      map.set(entry.slug, sanitizeCategory(entry.meta.category));
    }
  }
  localSlugCategoryMap = map;
  return map;
}

function getSanityProjectConfig(): { projectId: string; dataset: string } {
  let projectId = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || process.env.SANITY_PROJECT_ID || '';
  let dataset = process.env.NEXT_PUBLIC_SANITY_DATASET || process.env.SANITY_DATASET || '';
  if (!projectId || !dataset) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { getCloudflareContext } = require('@opennextjs/cloudflare');
      const env = getCloudflareContext?.()?.env;
      if (!projectId && typeof env?.NEXT_PUBLIC_SANITY_PROJECT_ID === 'string') {
        projectId = env.NEXT_PUBLIC_SANITY_PROJECT_ID;
      }
      if (!projectId && typeof env?.SANITY_PROJECT_ID === 'string') {
        projectId = env.SANITY_PROJECT_ID;
      }
      if (!dataset && typeof env?.NEXT_PUBLIC_SANITY_DATASET === 'string') {
        dataset = env.NEXT_PUBLIC_SANITY_DATASET;
      }
    } catch {
      // Ignore outside Cloudflare runtime
    }
  }
  return {
    projectId: projectId || 'cb3cdnq7',
    dataset: dataset || 'production',
  };
}

export function matchLegacyArticleSlug(pathname: string): string | null {
  const m = pathname.match(LEGACY_ARTICLE_PATH_RE);
  if (!m?.[2]) return null;
  let slug = m[2];
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // Keep raw segment if malformed percent-encoding
  }
  slug = slug.replace(/\.mdx$/i, '').trim();
  return slug || null;
}

export type FetchFn = typeof fetch;

export async function lookupArticleCategory(
  slug: string,
  fetchImpl: FetchFn = fetch
): Promise<string> {
  const now = Date.now();
  const cached = categoryCache.get(slug);
  if (cached && cached.expiresAt > now) {
    return cached.category;
  }

  // 1. Sanity CDN lookup (fast, bounded by SANITY_LOOKUP_TIMEOUT_MS)
  try {
    const { projectId, dataset } = getSanityProjectConfig();
    const groq = '*[_type == "article" && slug.current == $slug][0].category';
    const url = `https://${projectId}.apicdn.sanity.io/v2026-01-01/data/query/${dataset}?query=${encodeURIComponent(groq)}&%24slug=${encodeURIComponent(JSON.stringify(slug))}`;
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(SANITY_LOOKUP_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as { result?: unknown };
      if (typeof data?.result === 'string' && VALID_ARTICLE_CATEGORIES.has(data.result.toLowerCase().trim())) {
        const cat = sanitizeCategory(data.result);
        if (categoryCache.size >= 2048) categoryCache.clear();
        categoryCache.set(slug, { category: cat, expiresAt: now + CACHE_TTL_MS });
        return cat;
      }
    }
  } catch {
    // Timeout or network failure: fall through immediately to local index
  }

  // 2. Local posts-index.json fallback (sub-millisecond in-memory lookup)
  const localCat = getLocalSlugCategoryMap().get(slug);
  if (localCat) {
    if (categoryCache.size >= 2048) categoryCache.clear();
    categoryCache.set(slug, { category: localCat, expiresAt: now + CACHE_TTL_MS });
    return localCat;
  }

  // 3. Safe fallback (guaranteed valid category, never loops)
  return 'tech';
}

export async function resolveLegacyArticlePath(
  pathname: string,
  search = '',
  fetchImpl: FetchFn = fetch
): Promise<string | null> {
  const slug = matchLegacyArticleSlug(pathname);
  if (!slug) return null;
  const category = await lookupArticleCategory(slug, fetchImpl);
  const safeCat = sanitizeCategory(category);
  return `/vi/${safeCat}/${encodeURIComponent(slug)}${search}`;
}
