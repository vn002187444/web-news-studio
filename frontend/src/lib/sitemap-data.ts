import { getAllPostsUnified, getAllTagsUnified } from '@/lib/posts';
import { SITE_URL, isLegacyBoilerplateContent } from '@/lib/site';

export const POSTS_PER_SITEMAP = 500;
const CATEGORIES = [
  'world', 'tech', 'blockchain', 'game', 'finance',
  'lifestyle', 'sports', 'entertainment', 'education', 'science',
];

export interface SitemapUrlEntry {
  url: string;
  lastModified?: string;
  changeFrequency?: string;
  priority?: number;
}

export function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export async function getIndexablePosts() {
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

export async function getSitemapChunkIds(): Promise<number[]> {
  const posts = await getIndexablePosts();
  const postChunks = Math.max(1, Math.ceil(posts.length / POSTS_PER_SITEMAP));
  const ids: number[] = [0];
  for (let i = 1; i <= postChunks; i++) {
    ids.push(i);
  }
  return ids;
}

export async function getSitemapEntries(id: number): Promise<SitemapUrlEntry[] | null> {
  const baseUrl = SITE_URL.replace(/\/$/, '');
  const posts = await getIndexablePosts();

  if (id === 0) {
    const nowIso = new Date().toISOString();
    const homeRoutes: SitemapUrlEntry[] = [
      {
        url: `${baseUrl}/vi`,
        lastModified: nowIso,
        changeFrequency: 'always',
        priority: 1,
      },
    ];

    const categoryRoutes: SitemapUrlEntry[] = CATEGORIES.map((cat) => {
      const lastPost = posts.find((p) => p.meta.category.toLowerCase() === cat);
      const lastDate = lastPost
        ? new Date((lastPost.meta as any).updatedAt || lastPost.meta.publishedAt).toISOString()
        : nowIso;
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

    const tagRoutes: SitemapUrlEntry[] = tags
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
  if (id < 1 || start >= posts.length) return null;

  const slice = posts.slice(start, start + POSTS_PER_SITEMAP);
  return slice.map((article) => ({
    url: `${baseUrl}/vi/${article.meta.category}/${article.slug}`,
    lastModified: new Date((article.meta as any).updatedAt || article.meta.publishedAt).toISOString(),
    changeFrequency: 'never',
    priority: 0.6,
  }));
}
