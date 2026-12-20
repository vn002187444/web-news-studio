import { getAllPosts as getMdxPosts, getPostBySlugAsync as getMdxPostAsync, type PostMeta } from './mdx';
import { fetchSanityPosts, fetchSanityPost, fetchSanityByCategory, normalizePortableBody, type SanityArticle } from './sanity';
import { toSlug, decodeEscapedUnicode, cleanText, normalizeArticleMarkdown, sanitizeCategory, isHotlinkBlockedHost, resolveOgImageUrl } from './site';
import { cache } from 'react';

export interface UnifiedPost {
  slug: string;
  meta: PostMeta & {
    slug: string;
    authorAvatar?: string;
    authorRole?: string;
    authorBio?: string;
    categoryIcon?: string;
    categoryColor?: string;
    isLegacyBoilerplate?: boolean;
  };
  content: string;
  body?: any[]; // Portable Text (Sanity mới) — ưu tiên render
  schemaJsonLd?: string | Record<string, any> | null;
  source: 'sanity' | 'mdx';
}

/**
 * Sanity content occasionally carries literal \uXXXX escapes (bad RSS/CMS import).
 * Decode them at the source so titles, meta descriptions, Portable Text spans and
 * markdown fallbacks never reach the rendered HTML as "it\u2019s".
 */
function decodeDeep(value: any): any {
  if (typeof value === 'string') return decodeEscapedUnicode(value);
  if (Array.isArray(value)) return value.map(decodeDeep);
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) out[k] = decodeDeep(v);
    return out;
  }
  return value;
}

function safeArticleThumbnail(rawThumb: string | undefined | null, title: string, category: string): string {
  if (!rawThumb || isHotlinkBlockedHost(rawThumb)) {
    return resolveOgImageUrl(rawThumb, title, category);
  }
  return rawThumb;
}

function fromSanity(a: SanityArticle): UnifiedPost {
  const normalizedContent = a.content ? normalizeArticleMarkdown(a.content) : '';
  const normalizedBody = Array.isArray(a.body) && a.body.length > 0
    ? normalizePortableBody(a.body, normalizedContent)
    : a.body;
  // English twins store the localized title/description in both the base fields
  // and seoTitle/seoDescription. Prefer the localized SEO values when present
  // so the EN route never leaks Vietnamese metadata.
  const cleanTitle = cleanText(a.seoTitle || a.title);
  const cleanExcerpt = cleanText(a.seoDescription || a.excerpt);
  const safeCategory = sanitizeCategory(a.category) as SanityArticle['category'];
  return {
    slug: a.slug,
    meta: {
      title: cleanTitle,
      excerpt: cleanExcerpt,
      category: safeCategory,
      publishedAt: a.publishedAt,
      thumbnail: safeArticleThumbnail(a.thumbnail, cleanTitle, safeCategory),
      tags: (a.tags || []).map((tag) => decodeEscapedUnicode(tag)),
      author: a.authorDetail?.name || a.author || 'AI Editor',
      authorAvatar: a.authorDetail?.avatar || '',
      authorRole: a.authorDetail?.role || '',
      authorBio: a.authorDetail?.bio || '',
      categoryIcon: a.categoryDetail?.icon || '',
      categoryColor: a.categoryDetail?.color || '',
      slug: a.slug,
      isLegacyBoilerplate: Boolean(a.isLegacyBoilerplate),
    },
    content: normalizedContent,
    body: normalizedBody,
    schemaJsonLd: a.schemaJsonLd ? decodeDeep(a.schemaJsonLd) : undefined,
    source: 'sanity',
  };
}

function fromMdx(p: { slug: string; meta: PostMeta; content: string }): UnifiedPost {
  const safeThumb = safeArticleThumbnail(p.meta?.thumbnail, p.meta?.title || p.slug, p.meta?.category || 'tech');
  return {
    ...p,
    meta: { ...p.meta, thumbnail: safeThumb },
    source: 'mdx',
  };
}

const UNIFIED_CACHE_TTL_MS = 60_000;
let unifiedCache: { expiresAt: number; data: UnifiedPost[] } | null = null;
let unifiedInflight: Promise<UnifiedPost[]> | null = null;

/** Sanity-first, MDX fallback. Chưa config Sanity → dùng MDX như cũ (build không vỡ). */
export const getAllPostsUnified = cache(async (): Promise<UnifiedPost[]> => {
  const now = Date.now();
  if (unifiedCache && unifiedCache.expiresAt > now) {
    return unifiedCache.data;
  }
  if (unifiedInflight) return unifiedInflight;

  unifiedInflight = (async () => {
    const mdx = getMdxPosts().map(fromMdx);
    try {
      const sanity = await fetchSanityPosts();
      if (!sanity || sanity.length === 0) {
        unifiedCache = { expiresAt: Date.now() + UNIFIED_CACHE_TTL_MS, data: mdx };
        return mdx;
      }
      const sanityPosts = sanity.map(fromSanity);
      const seen = new Set(sanityPosts.map((p) => p.slug));
      const onlyMdx = mdx.filter((p) => !seen.has(p.slug));
      const merged = [...sanityPosts, ...onlyMdx].map((post) => ({
        post,
        time: Date.parse(post.meta.publishedAt) || 0,
      }));
      merged.sort((a, b) => b.time - a.time);
      const sorted = merged.map((x) => x.post);
      unifiedCache = { expiresAt: Date.now() + UNIFIED_CACHE_TTL_MS, data: sorted };
      return sorted;
    } catch {
      return mdx;
    } finally {
      unifiedInflight = null;
    }
  })();

  return unifiedInflight;
});

export const getPostUnified = cache(async (slug: string, locale: string = 'vi'): Promise<UnifiedPost | null> => {
  const loc = locale === 'en' ? 'en' : 'vi';
  try {
    const s = await fetchSanityPost(slug, loc);
    if (s) return fromSanity(s);
    // No English twin yet (older articles or ingest skipped translations.en):
    // fall back to the canonical Vietnamese article so the route still resolves.
    // This is an explicit content-availability fallback, NOT a silent locale
    // switch for articles that DO have an EN twin — those are returned above.
    if (loc === 'en') {
      const vi = await fetchSanityPost(slug, 'vi');
      if (vi) return fromSanity(vi);
    }
  } catch { /* fallback mdx */ }
  const m = await getMdxPostAsync(slug);
  return m ? fromMdx(m) : null;
});

export async function getPostsByCategoryUnified(category: string): Promise<UnifiedPost[]> {
  const cat = category.toLowerCase();
  try {
    const sanityOnly = await fetchSanityByCategory(cat);
    if (sanityOnly && sanityOnly.length > 0) {
      return sanityOnly.map(fromSanity).sort(
        (a, b) => new Date(b.meta.publishedAt).getTime() - new Date(a.meta.publishedAt).getTime()
      );
    }
  } catch { /* fallback merge */ }
  const all = await getAllPostsUnified();
  return all.filter((p) => p.meta.category.toLowerCase() === cat);
}

export async function searchPostsUnified(query: string, limit = 10): Promise<{ title: string; slug: string; category: string }[]> {
  const q = query.toLowerCase().trim().slice(0, 100);
  const all = await getAllPostsUnified();
  if (!q) return all.slice(0, limit).map((p) => ({ title: p.meta.title, slug: p.slug, category: p.meta.category }));
  return all
    .filter(
      (p) =>
        p.meta.title.toLowerCase().includes(q) ||
        p.meta.excerpt?.toLowerCase().includes(q) ||
        p.meta.tags?.some((t) => t.toLowerCase().includes(q))
    )
    .slice(0, limit)
    .map((p) => ({ title: p.meta.title, slug: p.slug, category: p.meta.category }));
}

/** Chuẩn hóa tag thành slug URL: "KBO League" → "kbo-league". */
export function tagToSlug(tag: string): string {
  return toSlug(tag);
}

export const TAG_ALIASES: Record<string, string> = {
  'bong-a': 'bong-da',
  'bat-ong-san': 'bat-dong-san',
  'lanh-ao': 'lanh-dao',
  'gia-inh': 'gia-dinh',
  'ai-su-quan-my': 'dai-su-quan-my',
  'tien-ien-tu': 'tien-dien-tu',
  'oc-to-than-kinh': 'doc-to-than-kinh',
  'tai-chinh-gia-inh': 'tai-chinh-gia-dinh',
  'ien-kinh-viet-nam': 'dien-kinh-viet-nam',
  'ty-phu-an-o': 'ty-phu-an-do',
  'e-thi-tuyen-dung': 'de-thi-tuyen-dung',
  'chien-luoc-bong-a': 'chien-luoc-bong-da',
  'phap-ly-tien-ien-tu': 'phap-ly-tien-dien-tu',
};

export function resolveTagAlias(slug: string): string {
  const s = (slug || '').toLowerCase().trim();
  return TAG_ALIASES[s] || s;
}

interface TagIndex {
  allTags: { tag: string; slug: string; count: number }[];
  bySlug: Map<string, { tag: string; posts: UnifiedPost[] }>;
}

const tagIndexCache = new WeakMap<UnifiedPost[], TagIndex>();

function getTagIndex(all: UnifiedPost[]): TagIndex {
  const cached = tagIndexCache.get(all);
  if (cached) return cached;

  const bySlug = new Map<string, { tag: string; posts: UnifiedPost[] }>();
  for (const p of all) {
    const seenForPost = new Set<string>();
    for (const t of p.meta.tags || []) {
      const raw = tagToSlug(t);
      if (!raw) continue;
      const canonical = resolveTagAlias(raw);
      if (seenForPost.has(canonical)) continue;
      seenForPost.add(canonical);
      let entry = bySlug.get(canonical);
      if (!entry) {
        entry = { tag: t, posts: [] };
        bySlug.set(canonical, entry);
      }
      entry.posts.push(p);
    }
  }

  const allTags = [...bySlug.entries()]
    .map(([slug, v]) => ({ tag: v.tag, slug, count: v.posts.length }))
    .sort((a, b) => b.count - a.count);

  const built: TagIndex = { allTags, bySlug };
  tagIndexCache.set(all, built);
  return built;
}

/** Lấy bài theo tag (so khớp slug hóa, hỗ trợ alias, không phân biệt hoa thường). Tag không tồn tại → []. */
export async function getPostsByTagUnified(tagSlug: string): Promise<{ tag: string; canonicalSlug: string; isAlias: boolean; posts: UnifiedPost[] }> {
  const rawSlug = (tagSlug || '').toLowerCase().trim().slice(0, 80);
  const canonicalSlug = resolveTagAlias(rawSlug);
  const isAlias = rawSlug !== canonicalSlug;

  const all = await getAllPostsUnified();
  const { bySlug } = getTagIndex(all);
  const hit = bySlug.get(canonicalSlug) || bySlug.get(rawSlug);

  return {
    tag: hit?.tag || canonicalSlug.replace(/-/g, ' '),
    canonicalSlug,
    isAlias,
    posts: hit?.posts || [],
  };
}

/** Liệt kê mọi tag đang có bài (kèm số lượng) — dùng cho generateStaticParams + tag cloud. */
export async function getAllTagsUnified(): Promise<{ tag: string; slug: string; count: number }[]> {
  const all = await getAllPostsUnified();
  return getTagIndex(all).allTags;
}
