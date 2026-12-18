import { getAllPostsUnified } from '@/lib/posts';
import { SITE_URL, SITE_NAME, CATEGORY_LABELS, cleanText, isLegacyBoilerplateContent } from '@/lib/site';

export const revalidate = 3600;

export async function GET() {
  let posts: Awaited<ReturnType<typeof getAllPostsUnified>> = [];
  try {
    posts = (await getAllPostsUnified()).filter((p) => {
      if (p.meta?.isLegacyBoilerplate) return false;
      return !isLegacyBoilerplateContent(p.meta?.title) && !isLegacyBoilerplateContent(p.meta?.excerpt);
    });
  } catch {
    posts = [];
  }

  const lines: string[] = [
    `# ${SITE_NAME} — Markdown Sitemap`,
    '',
    `> Canonical: ${SITE_URL}/vi`,
    `> RSS: ${SITE_URL}/api/feed | News Sitemap: ${SITE_URL}/sitemap-news.xml | LLMs: ${SITE_URL}/llms.txt`,
    '',
    '## Chuyên mục',
    ...Object.entries(CATEGORY_LABELS).map(
      ([slug, labels]) => `- [${labels.vi}](${SITE_URL}/vi/${slug})`
    ),
    '',
    '## Bài viết mới nhất (Top 100)',
    ...posts.slice(0, 100).map((p) => {
      const date = (p.meta.publishedAt || '').slice(0, 10);
      return `- [${cleanText(p.meta.title)}](${SITE_URL}/vi/${p.meta.category}/${p.slug})${date ? ` (${date})` : ''}`;
    }),
    '',
  ];

  return new Response(lines.join('\n'), {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
