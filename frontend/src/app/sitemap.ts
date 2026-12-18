import { MetadataRoute } from 'next';
import { getAllPostsUnified, getAllTagsUnified } from '@/lib/posts';
import { SITE_URL, isLegacyBoilerplateContent } from '@/lib/site';

export const revalidate = 3600; // Cache 1 giờ trên Edge/ISR

const POSTS_PER_SITEMAP = 500;
const CATEGORIES = [
  'world', 'tech', 'blockchain', 'game', 'finance',
  'lifestyle', 'sports', 'entertainment', 'education', 'science',
];

async function getIndexablePosts() {
  try {
    const posts = await getAllPostsUnified();
    return posts.filter((article) => {
      if (article.meta?.isLegacyBoilerplate) return false;
      const content = (article as any).content || '';
      const excerpt = article.meta?.excerpt || '';
      const title = article.meta?.title || '';
      return (
        !isLegacyBoilerplateContent(content) &&
        !isLegacyBoilerplateContent(excerpt) &&
        !isLegacyBoilerplateContent(title)
      );
    });
  } catch {
    return [];
  }
}

export async function generateSitemaps() {
  const posts = await getIndexablePosts();
  const postChunks = Math.max(1, Math.ceil(posts.length / POSTS_PER_SITEMAP));
  // id 0: trang chủ + chuyên mục + tags; id 1..N: từng lô 500 bài viết (tránh IncompleteRead >300KB)
  const ids: Array<{ id: number }> = [{ id: 0 }];
  for (let i = 1; i <= postChunks; i++) {
    ids.push({ id: i });
  }
  return ids;
}

export default async function sitemap(props: {
  id: Promise<string | number>;
}): Promise<MetadataRoute.Sitemap> {
  const rawId = await props.id;
  const id = Number(rawId) || 0;
  const baseUrl = SITE_URL;
  const posts = await getIndexablePosts();

  if (id === 0) {
    const homeRoutes: MetadataRoute.Sitemap = [
      {
        url: `${baseUrl}/vi`,
        lastModified: new Date(),
        changeFrequency: 'always',
        priority: 1,
      },
    ];

    const categoryRoutes: MetadataRoute.Sitemap = CATEGORIES.map((cat) => {
      const lastPost = posts.find((p) => p.meta.category.toLowerCase() === cat);
      const lastDate = lastPost
        ? new Date((lastPost.meta as any).updatedAt || lastPost.meta.publishedAt)
        : new Date();
      return {
        url: `${baseUrl}/vi/${cat}`,
        lastModified: lastDate,
        changeFrequency: 'daily',
        priority: 0.8,
      };
    });

    let tags: Awaited<ReturnType<typeof getAllTagsUnified>> = [];
    try {
      tags = await getAllTagsUnified();
    } catch {
      tags = [];
    }

    const tagRoutes: MetadataRoute.Sitemap = tags
      .filter((tagObj) => tagObj.count >= 3)
      .slice(0, 300)
      .map((tagObj) => ({
        url: `${baseUrl}/vi/tag/${tagObj.slug}`,
        changeFrequency: 'weekly',
        priority: 0.5,
      }));

    return [...homeRoutes, ...categoryRoutes, ...tagRoutes];
  }

  const start = (id - 1) * POSTS_PER_SITEMAP;
  const slice = posts.slice(start, start + POSTS_PER_SITEMAP);

  return slice.map((article) => ({
    url: `${baseUrl}/vi/${article.meta.category}/${article.slug}`,
    lastModified: new Date((article.meta as any).updatedAt || article.meta.publishedAt),
    changeFrequency: 'never',
    priority: 0.6,
  }));
}
