import { getPostUnified, getAllPostsUnified, UnifiedPost } from '@/lib/posts';
import { notFound, permanentRedirect } from 'next/navigation';
import { Metadata } from 'next';
import SingleArticleClient from './SingleArticleClient';
import { SITE_URL, absoluteUrl, smartTruncate, cleanText, NON_ARTICLE_SEGMENTS, isLegacyBoilerplateContent } from '@/lib/site';
import { optimizeThumbnail } from '@/lib/image';

export async function generateMetadata({ params }: { params: Promise<{ locale: string; slug: string; category: string }> }): Promise<Metadata> {
  const { locale, slug, category } = await params;
  const post = await getPostUnified(slug);

  if (!post) return {};

  // Resolve the canonical category (legacy /bai-viet/, /blog/ segments are not categories).
  const canonicalCategory = NON_ARTICLE_SEGMENTS.has(category) ? post.meta.category : category;
  const url = `/${locale}/${canonicalCategory}/${slug}`;
  const ogImageUrl = post.meta.thumbnail ? absoluteUrl(post.meta.thumbnail) : absoluteUrl('/icon-512x512.png');
  const title = cleanText(post.meta.title);
  const excerpt = cleanText(post.meta.excerpt);
  // Vietnamese is the indexable locale; /en stays out of the index (matches root layout).
  // Legacy low-quality boilerplate imports stay live but are noindexed until regenerated.
  const isLegacyThin = isLegacyBoilerplateContent(post.content)
    || isLegacyBoilerplateContent(post.meta?.excerpt)
    || isLegacyBoilerplateContent(post.meta?.title);
  const robots = (locale === 'en' || isLegacyThin)
    ? { index: false, follow: true }
    : { index: true, follow: true };

  return {
    title,
    description: smartTruncate(excerpt, 155) || title,
    alternates: {
      canonical: url,
      languages: {
        vi: `/vi/${canonicalCategory}/${slug}`,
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
  const post = await getPostUnified(slug);
  const allPosts = await getAllPostsUnified(); // Sanity-first, MDX fallback

  if (!post) {
    notFound();
  }

  // One canonical URL per article: /<locale>/<category>/<slug>.
  // Legacy duplicate paths (/bai-viet/<slug>, /blog/<slug>) and a mismatched
  // category must 301 to the canonical URL instead of rendering a duplicate.
  const canonicalCategory = NON_ARTICLE_SEGMENTS.has(category) ? post.meta.category : category;
  if (category !== canonicalCategory || post.meta.category !== canonicalCategory) {
    permanentRedirect(`/${locale}/${post.meta.category}/${slug}`);
  }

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
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: postTitle,
    description: postExcerpt,
    image: [heroThumb],
    datePublished: post.meta.publishedAt,
    dateModified: post.meta.publishedAt,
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
        name: post.meta.category,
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
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd).replace(/</g, '\\u003c') }}
      />
      {faqLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(faqLd).replace(/</g, '\\u003c') }}
        />
      )}
      <SingleArticleClient
        meta={{ ...post.meta, title: postTitle, excerpt: postExcerpt, thumbnail: heroThumb }}
        slug={slug}
        allPosts={relatedPosts}
        content={post.content}
        body={post.body}
      />
    </>
  );
}
