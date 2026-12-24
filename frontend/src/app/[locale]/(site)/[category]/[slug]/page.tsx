import { getPostUnified, getAllPostsUnified, UnifiedPost } from '@/lib/posts';
import { fetchSanityPost } from '@/lib/sanity';
import { notFound, permanentRedirect } from 'next/navigation';
import { Metadata } from 'next';
import SingleArticleClient from './SingleArticleClient';
import { SITE_URL, absoluteUrl, smartTruncate, formatNewsSeoTitle, cleanText, NON_ARTICLE_SEGMENTS, isLegacyBoilerplateContent, sanitizeCategory, getCategoryLabel, escapeJsonLd, decodeEscapedUnicode, resolveOgImageUrl } from '@/lib/site';
import { optimizeThumbnail } from '@/lib/image';

export async function generateMetadata({ params }: { params: Promise<{ locale: string; slug: string; category: string }> }): Promise<Metadata> {
  const { locale, slug, category } = await params;
  const post = await getPostUnified(slug, locale);

  if (!post) return {};

  const isEn = locale === 'en';

  // Only advertise an English alternate when an English twin actually exists.
  const enTwin = await fetchSanityPost(slug, 'en');
  const hasEnTwin = Boolean(enTwin);

  const safePostCategory = sanitizeCategory(post.meta.category);
  // Resolve the canonical category (legacy /bai-viet/, /blog/ segments are not categories).
  const canonicalCategory = NON_ARTICLE_SEGMENTS.has(category) ? safePostCategory : category;
  const url = `/${locale}/${canonicalCategory}/${slug}`;
  const { absoluteTitle: seoTitle, cleanHeadline: title } = formatNewsSeoTitle(post.meta.title);
  const ogImageUrl = resolveOgImageUrl(post.meta.thumbnail, title, getCategoryLabel(canonicalCategory, locale));
  const excerpt = cleanText(post.meta.excerpt);
  // Legacy low-quality boilerplate imports stay live but are noindexed until regenerated.
  // /en is noindexed unless a real English twin exists (matches hreflang=en alternate).
  const isLegacyThin = isLegacyBoilerplateContent(post.content)
    || isLegacyBoilerplateContent(post.meta?.excerpt)
    || isLegacyBoilerplateContent(post.meta?.title);
  const robots = ((isEn && !hasEnTwin) || isLegacyThin)
    ? { index: false, follow: true }
    : { index: true, follow: true };

  return {
    title: { absolute: seoTitle },
    description: smartTruncate(excerpt, 155) || title,
    alternates: {
      canonical: url,
      languages: {
        vi: `/vi/${canonicalCategory}/${slug}`,
        ...(hasEnTwin ? { en: `/en/${canonicalCategory}/${slug}` } : {}),
        'x-default': `/vi/${canonicalCategory}/${slug}`,
      },
    },
    robots,
    openGraph: {
      title,
      description: excerpt,
      url,
      type: 'article',
      publishedTime: post.meta.publishedAt,
      images: [{ url: ogImageUrl, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: excerpt,
      images: [ogImageUrl],
    },
  };
}

// ISR 1h: bài render 1 lần rồi phục vụ từ cache — giảm CPU/SSR trên Workers Free.
export const revalidate = 3600;

// Prerender 30 bài mới nhất cho 'vi' để build nhanh, các bài cũ phục vụ qua ISR cache 1h
export async function generateStaticParams() {
  try {
    const posts = await getAllPostsUnified();
    return posts.slice(0, 30).map((p) => ({
      locale: 'vi',
      category: p.meta.category,
      slug: p.slug
    }));
  } catch {
    return [];
  }
}

export default async function SingleArticlePage({ params }: { params: Promise<{ locale: string; slug: string; category: string }> }) {
  const { locale, slug, category } = await params;
  const post = await getPostUnified(slug, locale);

  if (!post) {
    notFound();
  }

  // One canonical URL per article: /<locale>/<category>/<slug>.
  // Legacy duplicate paths (/bai-viet/<slug>, /blog/<slug>) and a mismatched
  // category must redirect to the canonical URL instead of rendering a duplicate.
  const safePostCategory = sanitizeCategory(post.meta.category);
  const canonicalCategory = NON_ARTICLE_SEGMENTS.has(category) ? safePostCategory : category;
  if (category !== canonicalCategory || safePostCategory !== canonicalCategory) {
    permanentRedirect(`/${locale}/${safePostCategory}/${slug}`);
  }

  const allPosts = await getAllPostsUnified(); // Sanity-first, MDX fallback (only fetched after redirect/404 checks)

  // Gợi ý "Dành cho bạn" chỉ cần 12 bài gọn nhẹ (slug + meta tối thiểu).
  const relatedPosts = allPosts
    .filter((p) => p.slug !== slug)
    .sort(
      (a, b) =>
        (b.meta.category === category ? 1 : 0) - (a.meta.category === category ? 1 : 0)
    )
    .slice(0, 12)
    .map((p) => ({
      slug: p.slug,
      meta: { title: cleanText(p.meta.title), category: p.meta.category, thumbnail: p.meta.thumbnail },
    })) as unknown as UnifiedPost[];

  const pageUrl = `${SITE_URL}/${locale}/${canonicalCategory}/${slug}`;
  const postTitle = cleanText(post.meta.title);
  const postExcerpt = cleanText(post.meta.excerpt);
  // Ảnh hero nén tại nguồn (Sanity/Unsplash transform) — w=1600 cho màn retina
  const heroThumb = optimizeThumbnail(
    post.meta.thumbnail || 'https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=1200&q=80',
    1600,
    65
  );
  const defaultJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: postTitle,
    description: postExcerpt,
    image: [absoluteUrl(heroThumb)],
    datePublished: post.meta.publishedAt,
    dateModified: (post.meta as any).updatedAt || post.meta.publishedAt,
    mainEntityOfPage: { '@type': 'WebPage', '@id': pageUrl },
    inLanguage: locale === 'vi' ? 'vi-VN' : 'en-US',
    author: [{
      '@type': 'Person',
      name: typeof post.meta.author === 'string' ? post.meta.author : 'AI Editor',
    }],
    publisher: {
      '@type': 'Organization',
      name: 'News Studio',
      logo: { '@type': 'ImageObject', url: `${SITE_URL}/icon-512x512.png` },
    },
  };

  let jsonLd: Record<string, any> = defaultJsonLd;
  if (post.schemaJsonLd) {
    try {
      const parsed = typeof post.schemaJsonLd === 'string'
        ? JSON.parse(decodeEscapedUnicode(post.schemaJsonLd))
        : post.schemaJsonLd;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length > 0 && (parsed['@type'] || parsed.headline)) {
        jsonLd = {
          ...defaultJsonLd,
          ...parsed,
          '@context': parsed['@context'] || 'https://schema.org',
          '@type': parsed['@type'] || 'NewsArticle',
          headline: cleanText(parsed.headline || postTitle),
          description: cleanText(parsed.description || postExcerpt),
          image: parsed.image && (!Array.isArray(parsed.image) || parsed.image.length > 0)
            ? (Array.isArray(parsed.image)
                ? parsed.image.map((img: unknown) => (typeof img === 'string' ? absoluteUrl(img) : img))
                : typeof parsed.image === 'string'
                  ? absoluteUrl(parsed.image)
                  : parsed.image)
            : defaultJsonLd.image,
          mainEntityOfPage: parsed.mainEntityOfPage || defaultJsonLd.mainEntityOfPage,
          publisher: parsed.publisher || defaultJsonLd.publisher,
        };
      }
    } catch {
      jsonLd = defaultJsonLd;
    }
  }

  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: locale === 'vi' ? 'Trang chủ' : 'Home',
        item: `${SITE_URL}/${locale}`,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: getCategoryLabel(canonicalCategory, locale),
        item: `${SITE_URL}/${locale}/${canonicalCategory}`,
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: postTitle,
        item: pageUrl,
      },
    ],
  };

  const faqItems = (post.body || [])
    .filter((b: any) => b?._type === 'faqItem' && b?.question && b?.answer)
    .map((b: any) => ({
      '@type': 'Question',
      name: cleanText(String(b.question)),
      acceptedAnswer: {
        '@type': 'Answer',
        text: cleanText(String(b.answer)),
      },
    }));

  const faqLd = faqItems.length > 0
    ? {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: faqItems,
      }
    : null;

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: escapeJsonLd(JSON.stringify(jsonLd)) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: escapeJsonLd(JSON.stringify(breadcrumbLd)) }}
      />
      {faqLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: escapeJsonLd(JSON.stringify(faqLd)) }}
        />
      )}
      <SingleArticleClient
        meta={{ ...post.meta, title: postTitle, excerpt: postExcerpt, thumbnail: heroThumb }}
        slug={slug}
        allPosts={relatedPosts}
        content={post.body && post.body.length > 0 ? '' : post.content}
        body={post.body}
      />
    </>
  );
}
