import crypto from 'node:crypto';
import type { SanityClient } from '@sanity/client';
import type { PortableTextBlock, PortableTextCustomBlock } from './sanity';
import { cleanText, decodeEscapedUnicode, normalizeArticleMarkdown } from './site';

/**
 * UAPP v2.1 bilingual helper — English Sanity twin for AutoSEO dispatches.
 *
 * Ported from `audit-patches/wave-drive-hub/uapp-v21-bilingual-helper.ts` and adapted
 * to this repo's Sanity dataset:
 *
 * - The twin is written as `_type: 'post'` with a deterministic id `autoseo-en-<hash>`,
 *   NEVER as `_type: 'article'`. Every read path in this app (GROQ `LIST_QUERY`,
 *   `BY_SLUG_QUERY`, `BY_CATEGORY_QUERY`, RSS feed, sitemap, `/vi` ISR) filters
 *   `_type == "article"`, so an English `_type: 'article'` twin would duplicate
 *   Vietnamese entries in feeds/sitemaps and race `slug.current == $slug` lookups.
 *   Using an isolated doc type keeps the Vietnamese publish path byte-identical.
 * - FAQ entries use the registered `faqItem` block (`sanity/schemas/blocks.ts`)
 *   instead of the hub-only `faqSection`, so `body` stays valid Portable Text for
 *   this schema. `keyTakeaways` matches the registered block as well.
 * - This module performs **no image/S3 work**: `featuredImageUrl` must arrive already
 *   mirrored by `mirrorImageToS3()` (MinIO `https://s3.minds.io.vn`), so integrating
 *   the helper can never bypass, shadow or regress `src/lib/s3-mirror.ts`.
 *
 * `content` (raw Markdown) is stored alongside `body` for parity with the Vietnamese
 * `article` document shape.
 */

export interface BilingualTranslationInput {
  title: string;
  excerpt: string;
  contentMarkdown: string;
  metaTitle?: string;
  metaDescription?: string;
  keyTakeaways?: string[];
  faqs?: Array<{ question: string; answer: string }>;
}

function stripRedundantLeadingHeading(markdown: string, title: string): string {
  if (!markdown || !title) return markdown;
  return markdown.replace(/^#\s+([^\n]+)\n+/, (full, h1) => {
    const h1Clean = cleanText(h1).toLowerCase();
    const titleLower = title.toLowerCase();
    return h1Clean === titleLower || titleLower.startsWith(h1Clean) || h1Clean.startsWith(titleLower)
      ? ''
      : full;
  }).trim();
}

/**
 * Normalizes a raw UAPP v2.1 `translations.en` payload into `BilingualTranslationInput`.
 * Returns `null` when the payload is absent or has no usable title/content — the caller
 * then simply skips the twin (the Vietnamese publish is unaffected).
 */
export function normalizeBilingualTranslationInput(raw: unknown): BilingualTranslationInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const clean = (v: unknown) => cleanText(decodeEscapedUnicode(String(v || '')));

  const title = clean(r.title || r.metaTitle);
  const contentMarkdown = stripRedundantLeadingHeading(
    normalizeArticleMarkdown(String(r.contentMarkdown || r.contentHtml || r.content || '')),
    title
  );
  if (!title || !contentMarkdown) return null;

  return {
    title,
    excerpt: clean(r.excerpt || r.metaDescription || r.seoDescription).slice(0, 500),
    contentMarkdown,
    metaTitle: clean(r.metaTitle) || undefined,
    metaDescription: clean(r.metaDescription) || undefined,
  };
}

/**
 * Atomically upserts the English Sanity Portable Text twin document when AutoSEO
 * dispatches a UAPP v2.1 payload containing `translations.en`.
 * Never uses rehype-raw; converts clean Markdown -> Portable Text blocks.
 */
export async function upsertEnglishSanityTwin(params: {
  client: SanityClient;
  baseSlug: string;
  category: string;
  featuredImageUrl?: string;
  tags: string[];
  canonicalUrl?: string;
  en: BilingualTranslationInput;
  markdownToBlocks: (md: string) => Array<PortableTextBlock | PortableTextCustomBlock>;
}): Promise<Record<string, unknown> | null> {
  const { client, baseSlug, category, featuredImageUrl, tags, canonicalUrl, en, markdownToBlocks } = params;
  if (!en?.title || !en?.contentMarkdown) return null;

  const docId = `autoseo-en-${crypto.createHash('sha1').update(baseSlug).digest('hex').slice(0, 16)}`;
  const bodyBlocks: Array<PortableTextBlock | PortableTextCustomBlock> = markdownToBlocks(en.contentMarkdown);

  if (en.keyTakeaways?.length) {
    bodyBlocks.unshift({
      _type: 'keyTakeaways',
      _key: `kt-${crypto.randomBytes(4).toString('hex')}`,
      items: en.keyTakeaways,
    });
  }
  if (en.faqs?.length) {
    for (const f of en.faqs) {
      bodyBlocks.push({
        _type: 'faqItem',
        _key: `faq-${crypto.randomBytes(4).toString('hex')}`,
        question: f.question,
        answer: f.answer,
      });
    }
  }

  const doc: Record<string, unknown> = {
    _id: docId,
    _type: 'post',
    language: 'en',
    title: en.title.normalize('NFC'),
    slug: { _type: 'slug', current: baseSlug },
    excerpt: (en.excerpt || '').normalize('NFC'),
    category,
    tags,
    content: en.contentMarkdown,
    mainImageUrl: featuredImageUrl || undefined,
    seoTitle: en.metaTitle || en.title,
    seoDescription: en.metaDescription || en.excerpt,
    canonicalUrl: canonicalUrl || undefined,
    publishedAt: new Date().toISOString(),
    body: bodyBlocks,
  };

  return client.createOrReplace(doc as any) as Promise<Record<string, unknown>>;
}
