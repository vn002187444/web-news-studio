import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { getSanityClient, markdownToBlocks, injectChartEmbedIfEligible } from '@/lib/sanity';
import { cleanText, decodeEscapedUnicode, normalizeArticleMarkdown, sanitizeCategory } from '@/lib/site';

export const dynamic = 'force-dynamic';

const PARTNER_SECRET = process.env.AUTOSEO_PARTNER_SECRET || process.env.AUTOSEO_WEBHOOK_SECRET || '';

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

  const tsNum = parseInt(ts, 10);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > 5 * 60 * 1000) return false;

  const expectedPayload = `${ts}.${nonce}.${rawBody}`;
  const providedHex = sig.replace(/^v1=/, '').replace(/^sha256=/, '');
  const computedHex = crypto.createHmac('sha256', PARTNER_SECRET).update(expectedPayload).digest('hex');
  return timingSafeEqualStr(computedHex, providedHex);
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

export async function GET(req: NextRequest, { params }: { params: Promise<{ action?: string[] }> }) {
  const resolved = await params;
  const action = (resolved.action || []).join('/');

  if (action === 'health') {
    return NextResponse.json({
      status: 'ok',
      service: 'MStudio Web News',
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
    return NextResponse.json({
      success: false,
      error: 'Sanity write client not configured',
      missing: { projectId: !(cfgProjectId || ctxProjectId), token: !tokenPresent },
      dbg: {
        hasProcessToken: Boolean(process.env.SANITY_API_TOKEN),
        hasCtxToken: Boolean(ctxToken),
        processProjectId: Boolean(cfgProjectId),
        ctxProjectId: Boolean(ctxProjectId),
        sanityErr, ctxErr, sanityType: typeof sanity,
      }
    }, { status: 503 });
  }

  const category = normalizeCategory(payload.categories || payload.category);
  const tags = normalizeTags(payload.tags);
  const thumbnail = String(payload.featuredImage?.url || payload.featuredImageUrl || payload.coverImage || '').trim();
  const author = String(payload.author || 'AutoSEO AI');
  const parsedDate = payload.publishedAt ? new Date(payload.publishedAt) : null;
  const publishedAt = parsedDate && !Number.isNaN(parsedDate.getTime())
    ? parsedDate.toISOString()
    : new Date().toISOString();
  const body = injectChartEmbedIfEligible(markdownToBlocks(contentMarkdown), category, title);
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

  const siteBase = (process.env.NEXT_PUBLIC_SITE_URL || 'https://news.minds.io.vn').replace(/\/$/, '');
  const publishedUrl = `${siteBase}/vi/${category}/${slug}`;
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
