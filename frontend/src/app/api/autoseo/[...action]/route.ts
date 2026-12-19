import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import crypto from 'node:crypto';
import { getSanityClient, markdownToBlocks, injectChartEmbedIfEligible, type PortableTextBlock, type PortableTextCustomBlock } from '@/lib/sanity';
import { cleanText, decodeEscapedUnicode, normalizeArticleMarkdown, sanitizeCategory } from '@/lib/site';
import { mirrorImageToS3 } from '@/lib/s3-mirror';
import { normalizeBilingualTranslationInput, upsertEnglishSanityTwin } from '@/lib/uapp-v21-bilingual-helper';

export const dynamic = 'force-dynamic';

const PARTNER_SECRET = process.env.AUTOSEO_PARTNER_SECRET || process.env.AUTOSEO_WEBHOOK_SECRET || '';
const NONCE_TTL_MS = 5 * 60 * 1000;
const MAX_NONCES = 5000;
const seenNonces = new Map<string, number>();

function recordNonceOnce(nonce: string, now: number): boolean {
  const existing = seenNonces.get(nonce);
  if (existing && now - existing <= NONCE_TTL_MS) return false;
  if (seenNonces.size >= MAX_NONCES) {
    for (const [k, t] of seenNonces) {
      if (now - t > NONCE_TTL_MS) seenNonces.delete(k);
    }
    if (seenNonces.size >= MAX_NONCES) {
      const oldest = seenNonces.keys().next().value;
      if (oldest) seenNonces.delete(oldest);
    }
  }
  seenNonces.set(nonce, now);
  return true;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);
  if (aa.length !== bb.length) return false;
  return crypto.timingSafeEqual(aa, bb);
}

function verifySignature(rawBody: string, req: NextRequest): boolean {
  if (!PARTNER_SECRET) {
    console.error('[autoseo] Missing AUTOSEO_PARTNER_SECRET/AUTOSEO_WEBHOOK_SECRET');
    return false;
  }

  const auth = req.headers.get('authorization') || '';
  if (auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (timingSafeEqualStr(token, PARTNER_SECRET)) return true;
  }
  const apiKey = req.headers.get('x-api-key') || req.headers.get('x-autoseo-key') || '';
  if (apiKey && timingSafeEqualStr(apiKey, PARTNER_SECRET)) return true;

  const ts = req.headers.get('x-autoseo-timestamp') || '';
  const nonce = req.headers.get('x-autoseo-nonce') || '';
  const sig = req.headers.get('x-autoseo-signature-256') || req.headers.get('x-autoseo-signature') || '';
  if (!ts || !nonce || !sig) return false;

  const now = Date.now();
  const tsNum = parseInt(ts, 10);
  if (!Number.isFinite(tsNum) || Math.abs(now - tsNum) > NONCE_TTL_MS) return false;

  const expectedPayload = `${ts}.${nonce}.${rawBody}`;
  const providedHex = sig.replace(/^v1=/, '').replace(/^sha256=/, '');
  const computedHex = crypto.createHmac('sha256', PARTNER_SECRET).update(expectedPayload).digest('hex');
  if (!timingSafeEqualStr(computedHex, providedHex)) return false;
  return recordNonceOnce(nonce, now);
}

const CATEGORY_MAP: Record<string, string> = {
  'cong-nghe': 'tech', 'ai-search': 'tech', 'ai': 'tech', 'tech': 'tech',
  'doi-song': 'lifestyle', 'life': 'lifestyle', 'lifestyle': 'lifestyle',
  'the-gioi': 'world', 'world': 'world',
  'kinh-doanh': 'finance', 'finance': 'finance',
  'blockchain': 'blockchain', 'game': 'game',
  'sports': 'sports', 'the-thao': 'sports',
  'entertainment': 'entertainment', 'giai-tri': 'entertainment',
  'education': 'education', 'giao-duc': 'education',
  'science': 'science', 'khoa-hoc': 'science',
};

function normalizeCategory(raw: unknown): string {
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const slug = typeof item === 'string'
        ? item
        : (item && typeof item === 'object' ? String((item as any).slug || (item as any).name || '') : '');
      const mapped = CATEGORY_MAP[slug.toLowerCase().trim()];
      if (mapped) return sanitizeCategory(mapped);
    }
  }
  if (typeof raw === 'string') return sanitizeCategory(CATEGORY_MAP[raw.toLowerCase().trim()] || raw);
  return 'tech';
}

function normalizeSchemaJsonLd(raw: unknown): string | undefined {
  if (!raw) return undefined;
  let parsed: any = raw;
  if (typeof raw === 'string') {
    const cleaned = decodeEscapedUnicode(raw).trim();
    if (!cleaned || cleaned === '{}' || cleaned === '[]') return undefined;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      return undefined;
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  if (Object.keys(parsed).length === 0) return undefined;
  if (!parsed['@type'] && !parsed.headline && !parsed.name) return undefined;
  return JSON.stringify(parsed);
}

function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 12);
}

function extractFeaturedImage(payload: any): string {
  const fi = payload?.featuredImage;
  const raw =
    (typeof fi === 'string' ? fi : fi?.url || fi?.src) ||
    payload?.featuredImageUrl ||
    payload?.coverImage ||
    payload?.thumbnail ||
    payload?.image ||
    '';
  return decodeEscapedUnicode(String(raw))
    .replace(/&#0*38;/gi, '&')
    .replace(/&amp;/gi, '&')
    .trim();
}

function extractTakeaways(payload: any): string[] {
  const raw = payload?.takeaways ?? payload?.keyTakeaways;
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
  return list
    .map((item: unknown) => {
      if (typeof item === 'string') return cleanText(item);
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        return cleanText(String(obj.text ?? obj.title ?? obj.point ?? obj.content ?? ''));
      }
      return '';
    })
    .filter(Boolean)
    .slice(0, 6);
}

function extractFaqItems(payload: any): Array<{ question: string; answer: string }> {
  const raw = payload?.faq ?? payload?.faqs;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item: unknown) => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const question = cleanText(String(obj.question ?? obj.q ?? ''))
        .replace(/^(?:Q|Hỏi)\s*\d*\s*[:.\-]\s*/i, '')
        .trim();
      const answer = cleanText(String(obj.answer ?? obj.a ?? ''))
        .replace(/^(?:A|Đáp|Trả lời)\s*\d*\s*[:.\-]\s*/i, '')
        .trim();
      return question && answer ? { question, answer } : null;
    })
    .filter((x): x is { question: string; answer: string } => Boolean(x))
    .slice(0, 10);
}

function mergeStructuredBlocks(
  blocks: Array<PortableTextBlock | PortableTextCustomBlock>,
  takeaways: string[],
  faqs: Array<{ question: string; answer: string }>
): Array<PortableTextBlock | PortableTextCustomBlock> {
  const key = () => crypto.randomBytes(4).toString('hex');
  const next = [...blocks];

  if (takeaways.length > 0 && !next.some((b: any) => b?._type === 'keyTakeaways')) {
    next.unshift({
      _type: 'keyTakeaways',
      _key: `kt-${key()}`,
      items: takeaways,
    });
  }

  if (faqs.length > 0 && !next.some((b: any) => b?._type === 'faqItem')) {
    const hasFaqHeading = next.some((b: any) => {
      if (b?._type !== 'block' || !/^h[23]$/.test(b?.style || '')) return false;
      const txt = (b.children || []).map((c: any) => c?.text || '').join(' ');
      return /câu hỏi thường gặp|faq/i.test(txt);
    });

    const faqBlocks: Array<PortableTextBlock | PortableTextCustomBlock> = [];
    if (!hasFaqHeading) {
      faqBlocks.push({
        _type: 'block',
        _key: `faq-h2-${key()}`,
        style: 'h2',
        children: [{ _type: 'span', _key: `faq-span-${key()}`, text: 'Câu hỏi thường gặp' }],
        markDefs: [],
      });
    }
    for (const f of faqs) {
      faqBlocks.push({
        _type: 'faqItem',
        _key: `faq-${key()}`,
        question: f.question,
        answer: f.answer,
      });
    }

    const attrIdx = next.findIndex((b: any) => b?._type === 'sourceAttribution');
    if (attrIdx >= 0) {
      next.splice(attrIdx, 0, ...faqBlocks);
    } else {
      next.push(...faqBlocks);
    }
  }

  return next;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ action?: string[] }> }) {
  const resolved = await params;
  const action = (resolved.action || []).join('/');

  if (action === 'health') {
    return NextResponse.json({
      status: 'ok',
      service: 'News Studio',
      canPublish: true,
      protocolVersion: '1.0',
      timestamp: new Date().toISOString(),
    });
  }

  if (action === 'categories') {
    const categories = [
      { id: 'tech', slug: 'tech', name: 'Công nghệ' },
      { id: 'world', slug: 'world', name: 'Thế giới' },
      { id: 'blockchain', slug: 'blockchain', name: 'Blockchain' },
      { id: 'game', slug: 'game', name: 'Game' },
      { id: 'finance', slug: 'finance', name: 'Tài chính' },
      { id: 'lifestyle', slug: 'lifestyle', name: 'Đời sống' },
      { id: 'sports', slug: 'sports', name: 'Thể thao' },
      { id: 'entertainment', slug: 'entertainment', name: 'Giải trí' },
      { id: 'education', slug: 'education', name: 'Giáo dục' },
      { id: 'science', slug: 'science', name: 'Khoa học' },
    ];
    return NextResponse.json({ categories });
  }

  if (action === 'indexed-urls') {
    const rawLimit = parseInt(req.nextUrl.searchParams.get('limit') || '100', 10);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, rawLimit)) : 100;
    const sanity = getSanityClient(false);
    if (!sanity) return NextResponse.json({ items: [], error: 'sanity-not-configured' }, { status: 503 });
    const rows = await sanity.fetch(
      `*[_type == "article" && defined(slug.current)] | order(publishedAt desc)[0...$limit]{ "id": _id, "slug": slug.current, title, category }`,
      { limit }
    );
    const base = (process.env.NEXT_PUBLIC_SITE_URL || 'https://news.minds.io.vn').replace(/\/$/, '');
    const items = (rows || []).map((r: any) => {
      const cat = sanitizeCategory(r.category);
      return {
        id: r.id || r.slug,
        slug: r.slug,
        title: cleanText(r.title),
        category: cat,
        canonicalUrl: `${base}/vi/${cat}/${r.slug}`,
      };
    });
    return NextResponse.json({ items });
  }

  return NextResponse.json({ error: `Unsupported action: ${action}` }, { status: 404 });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ action?: string[] }> }) {
  const resolved = await params;
  const action = (resolved.action || []).join('/');
  const rawBody = await req.text();

  if (!verifySignature(rawBody, req)) {
    return NextResponse.json({ success: false, error: 'Invalid signature or unauthorized' }, { status: 401 });
  }

  if (action !== 'publish') {
    return NextResponse.json({ success: false, error: `Unsupported action: ${action}` }, { status: 404 });
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON payload' }, { status: 400 });
  }

  const clean = (s: unknown) => cleanText(
    decodeEscapedUnicode(String(s || ''))
      .replace(/^```(?:markdown|md|html)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .replace(/^---[\s\S]*?---\s*/m, '')
  );

  const title = clean(payload.title || payload.metaTitle);
  const slug = String(payload.slug || '').trim();
  const rawMarkdown = String(payload.contentMarkdown || payload.contentHtml || payload.content || '');
  let contentMarkdown = normalizeArticleMarkdown(rawMarkdown);
  // Remove redundant leading `# <Title>` line if it repeats the article title
  contentMarkdown = contentMarkdown.replace(/^#\s+([^\n]+)\n+/, (full, h1) => {
    const h1Clean = cleanText(h1).toLowerCase();
    const titleLower = title.toLowerCase();
    return h1Clean === titleLower || titleLower.startsWith(h1Clean) || h1Clean.startsWith(titleLower)
      ? ''
      : full;
  }).trim();
  const excerpt = clean(payload.excerpt || payload.seo?.metaDescription || payload.metaDescription || '').slice(0, 500);
  if (!title || !slug || !contentMarkdown) {
    return NextResponse.json({ success: false, error: 'Missing required fields: title, slug, contentMarkdown' }, { status: 400 });
  }

  let sanity: any = null;
  let sanityErr = '';
  try {
    sanity = getSanityClient(true);
  } catch (e: any) {
    sanityErr = String(e?.message || e).slice(0, 120);
  }
  if (!sanity) {
    const cfgProjectId = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || process.env.SANITY_PROJECT_ID || '';
    let tokenPresent = Boolean(process.env.SANITY_API_TOKEN);
    let ctxErr = '';
    let ctxToken = '';
    let ctxProjectId = '';
    try {
      const { getCloudflareContext } = require('@opennextjs/cloudflare');
      const ctx = getCloudflareContext?.();
      ctxToken = ctx?.env?.SANITY_API_TOKEN || '';
      ctxProjectId = ctx?.env?.NEXT_PUBLIC_SANITY_PROJECT_ID || ctx?.env?.SANITY_PROJECT_ID || '';
      tokenPresent = tokenPresent || Boolean(ctxToken);
    } catch (e: any) { ctxErr = String(e?.message || e).slice(0, 80); }
    console.error('[autoseo] Sanity write client missing config', {
      missingProjectId: !(cfgProjectId || ctxProjectId),
      missingToken: !tokenPresent,
      sanityErr,
      ctxErr,
    });
    return NextResponse.json(
      { success: false, error: 'Sanity write client not configured' },
      { status: 503 }
    );
  }

  const category = normalizeCategory(payload.categories || payload.category);
  const tags = normalizeTags(payload.tags);
  const rawThumbnail = extractFeaturedImage(payload);
  const thumbnail = rawThumbnail ? await mirrorImageToS3(rawThumbnail) : '';
  const author = String(payload.author || 'AutoSEO AI');
  const parsedDate = payload.publishedAt ? new Date(payload.publishedAt) : null;
  const publishedAt = parsedDate && !Number.isNaN(parsedDate.getTime())
    ? parsedDate.toISOString()
    : new Date().toISOString();
  const takeaways = extractTakeaways(payload);
  const faqs = extractFaqItems(payload);
  const baseBlocks = mergeStructuredBlocks(markdownToBlocks(contentMarkdown), takeaways, faqs);
  const body = injectChartEmbedIfEligible(baseBlocks, category, title);
  const schemaJsonLd = normalizeSchemaJsonLd(payload.schemaJsonLd);

  const doc: any = {
    _type: 'article',
    _id: `article-${slug}`.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128),
    title,
    slug: { _type: 'slug', current: slug },
    excerpt,
    content: contentMarkdown,
    body,
    category,
    tags,
    thumbnail,
    author,
    publishedAt,
    views: 0,
    ...(schemaJsonLd ? { schemaJsonLd } : {}),
    authorRef: { _type: 'reference', _ref: `author-${category}` },
    categoryRef: { _type: 'reference', _ref: `category-${category}` },
  };

  let articleId = doc._id;
  try {
    const existing = await sanity.fetch(`*[_type == "article" && slug.current == $slug][0]._id`, { slug });
    if (existing) {
      articleId = existing;
      await sanity.patch(existing).set({
        title, excerpt, content: contentMarkdown, body, category, tags, thumbnail, author, publishedAt,
        ...(schemaJsonLd ? { schemaJsonLd } : {}),
        authorRef: doc.authorRef, categoryRef: doc.categoryRef,
      }).commit({ autoGenerateArrayKeys: true });
    } else {
      await sanity.create(doc);
    }
  } catch (err: any) {
    console.error('[autoseo] sanity publish failed', err);
    return NextResponse.json({ success: false, error: err?.message || 'Sanity publish failed' }, { status: 500 });
  }

  try {
    revalidatePath('/vi');
    revalidatePath(`/vi/${category}`);
    revalidatePath(`/vi/${category}/${slug}`);
  } catch { /* ignore outside Next request cache */ }

  const siteBase = (process.env.NEXT_PUBLIC_SITE_URL || 'https://news.minds.io.vn').replace(/\/$/, '');
  const publishedUrl = `${siteBase}/vi/${category}/${slug}`;

  // UAPP v2.1 bilingual twin (best-effort): only runs when the payload carries
  // `translations.en`. Failures are logged and NEVER change the Vietnamese publish result.
  const enRaw = payload?.translations?.en;
  const enTranslation = normalizeBilingualTranslationInput(enRaw);
  if (enTranslation) {
    enTranslation.keyTakeaways = extractTakeaways(enRaw);
    enTranslation.faqs = extractFaqItems(enRaw);
    try {
      // EN featured image goes through the SAME MinIO mirror as the VI thumbnail,
      // so s3-mirror.ts keeps owning all S3/MinIO uploads (falls back to the original URL).
      const enThumb = await mirrorImageToS3(extractFeaturedImage(enRaw) || thumbnail);
      await upsertEnglishSanityTwin({
        client: sanity,
        baseSlug: slug,
        category,
        featuredImageUrl: enThumb,
        tags,
        canonicalUrl: `${siteBase}/en/${category}/${slug}`,
        en: enTranslation,
        markdownToBlocks,
      });
    } catch (err: any) {
      console.error('[autoseo] EN twin upsert failed (VI publish unaffected)', err?.message || err);
    }
  }

  return NextResponse.json({ success: true, articleId, publishedUrl, url: publishedUrl, slug, category });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ action?: string[] }> }) {
  const resolved = await params;
  const action = (resolved.action || []).join('/');
  const rawBody = await req.text();

  if (!verifySignature(rawBody, req)) {
    return NextResponse.json({ success: false, error: 'Invalid signature or unauthorized' }, { status: 401 });
  }

  if (!action.startsWith('articles/')) {
    return NextResponse.json({ success: false, error: `Unsupported action: ${action}` }, { status: 404 });
  }

  const target = decodeURIComponent(action.replace(/^articles\//, '')).trim();
  if (!target) return NextResponse.json({ success: false, error: 'Missing article id/slug' }, { status: 400 });

  const sanity = getSanityClient(true);
  if (!sanity) return NextResponse.json({ success: false, error: 'Sanity write client not configured' }, { status: 503 });

  try {
    const existing = await sanity.fetch(
      `*[_type == "article" && (slug.current == $target || _id == $target)][0]._id`,
      { target }
    );
    if (existing) await sanity.delete(existing);
    return NextResponse.json({ success: true, deleted: Boolean(existing), target });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Delete failed' }, { status: 500 });
  }
}
